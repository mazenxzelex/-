require('dotenv').config()
const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, Events, PermissionsBitField } = require('discord.js')
const fs = require('fs')
const path = require('path')

const TOKEN = process.env.token
if (!TOKEN) { console.error('❌ token مش موجود'); process.exit(1) }

const DATA_FILE = path.join(__dirname, 'data.json')
if (!fs.existsSync(DATA_FILE)) fs.writeFileSync(DATA_FILE, JSON.stringify({ guilds: {}, freeUsers: {} }, null, 2), 'utf8')
function readData(){ return JSON.parse(fs.readFileSync(DATA_FILE,'utf8')) }
function writeData(d){ fs.writeFileSync(DATA_FILE, JSON.stringify(d, null, 2), 'utf8') }

const PROBOT_ID = "282859044593598464"   // ProBot
const BANK_ID = "1294256280617091072"    // البنك

const commands = [
  new SlashCommandBuilder().setName('room_adds').setDescription('حدد روم المراجعة').addChannelOption(opt=>opt.setName('channel').setDescription('قناة').setRequired(true)).toJSON(),
  new SlashCommandBuilder().setName('new_adds').setDescription('أضف/حدّث إعلانات').addStringOption(opt=>opt.setName('ads').setDescription('اسم:سعر').setRequired(true)).toJSON(),
  new SlashCommandBuilder().setName('list_adds').setDescription('عرض الإعلانات').toJSON(),
]

const rest = new REST({ version: '10' }).setToken(TOKEN)
;(async () => {
  try {
    const app = await rest.get(Routes.oauth2CurrentApplication())
    const appId = app?.id
    if (!appId) throw new Error('No app id')
    await rest.put(Routes.applicationCommands(appId), { body: commands })
  } catch (e) { console.error(e) }
})()

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] })

client.once('ready', () => { console.log(`✅ Logged in as ${client.user.tag}`) })

let pendingTransfers = {}

client.on('messageCreate', msg=>{
  if(msg.author.id!==PROBOT_ID) return
  const regex = /\*\*ـ?.+?,\s*قام بتحويل\s+`\$(\d+)`\s+ل\s+<@!?(\d+)>\s*\*\*/
  const m = msg.content.match(regex)
  if(!m) return
  const amount = parseInt(m[1])
  const receiverId = m[2]
  for(const key in pendingTransfers){
    const p = pendingTransfers[key]
    if(receiverId===BANK_ID && amount>=p.price && Date.now()<p.expiresAt){
      p.valid=true
      console.log(`✅ تحويل ناجح: ${amount}$ للبنك`)
    }
  }
})

client.on(Events.InteractionCreate, async interaction => {
  try {
    if (interaction.isChatInputCommand()) {
      const guildId = interaction.guildId
      const data = readData()
      if (!data.guilds[guildId]) data.guilds[guildId] = { ads: [], reviewChannel: null, postedMessageId: null, points:{} }

      if (interaction.commandName === 'room_adds') {
        if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) return interaction.reply({ content: '❌ صلاحيات', ephemeral: true })
        const channel = interaction.options.getChannel('channel', true)
        data.guilds[guildId].reviewChannel = channel.id
        writeData(data)
        return interaction.reply({ content: `✅ تم`, ephemeral: true })
      }

      if (interaction.commandName === 'new_adds') {
        if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) return interaction.reply({ content: '❌ صلاحيات', ephemeral: true })
        const raw = interaction.options.getString('ads', true)
        const regex = /([^:]+):\s*([0-9]+)/g
        const matches = []
        let m
        while ((m = regex.exec(raw)) !== null) matches.push({ name:m[1].trim(), price:parseInt(m[2].trim()) })
        if (matches.length===0) return interaction.reply({ content: '❌ صيغة خطأ', ephemeral: true })
        data.guilds[guildId].ads = matches
        writeData(data)
        const embed = new EmbedBuilder().setTitle('اختر إعلانك').setTimestamp()
        const options = matches.slice(0, 25).map((a, i) => ({ label:a.name, description:`السعر: ${a.price}`, value:`${i}` }))
        const row = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`select_add_${guildId}`).setPlaceholder('اختر...').addOptions(options))
        const sent = await interaction.channel.send({ embeds: [embed], components: [row] })
        data.guilds[guildId].postedMessageId = sent.id
        writeData(data)
        return interaction.reply({ content: '✅ تم', ephemeral: true })
      }

      if (interaction.commandName === 'list_adds') {
        const ads = data.guilds[guildId]?.ads || []
        if (ads.length === 0) return interaction.reply({ content: 'لا يوجد', ephemeral: true })
        const lines = ads.map(a => `• **${a.name}** — ${a.price}`)
        return interaction.reply({ content: lines.join('\n'), ephemeral: true })
      }
    }

    if (interaction.isStringSelectMenu()) {
      if (!interaction.customId.startsWith('select_add_')) return
      const guildId = interaction.guildId
      const data = readData()
      const ads = data.guilds[guildId]?.ads || []
      const idx = parseInt(interaction.values[0], 10)
      const ad = ads[idx]
      if (!ad) return interaction.reply({ content: 'خطأ', ephemeral: true })
      pendingTransfers[interaction.user.id+"_"+guildId+"_"+idx] = { price:ad.price, expiresAt:Date.now()+120000, valid:false }
      const embed = new EmbedBuilder().setTitle(`${ad.name}`).setDescription(`السعر: ${ad.price}`).setTimestamp()
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`paid_${guildId}_${idx}`).setLabel('لقد حولت').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`points_${guildId}_${idx}`).setLabel('نقاطي').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`request_${guildId}_${idx}`).setLabel('طلب إعلان').setStyle(ButtonStyle.Primary)
      )
      return interaction.reply({ embeds:[embed], components:[row], ephemeral:true })
    }

    if(interaction.isButton()){
      const [action,guildId,idx] = interaction.customId.split('_')
      const data = readData()
      if(!data.guilds[guildId]) return
      const ad = data.guilds[guildId].ads[parseInt(idx)]
      if(!ad) return

      if(action==="paid"){
        const key = interaction.user.id+"_"+guildId+"_"+idx
        const freeMode = data.freeUsers?.[interaction.user.id]
        if(freeMode || (pendingTransfers[key] && pendingTransfers[key].valid)){
          if(!data.guilds[guildId].points[interaction.user.id]) data.guilds[guildId].points[interaction.user.id]={}
          data.guilds[guildId].points[interaction.user.id][ad.name]=(data.guilds[guildId].points[interaction.user.id][ad.name]||0)+1
          writeData(data)
          delete pendingTransfers[key]
          return interaction.reply({ content:"✅ تمت إضافة نقطة", ephemeral:true })
        } else return interaction.reply({ content:"❌ لا يوجد تحويل", ephemeral:true })
      }

      if(action==="points"){
        const pts = data.guilds[guildId].points?.[interaction.user.id]?.[ad.name]||0
        return interaction.reply({ content:`رصيدك من ${ad.name}: ${pts}`, ephemeral:true })
      }

      if(action==="request"){
        const pts = data.guilds[guildId].points?.[interaction.user.id]?.[ad.name]||0
        if(pts<=0) return interaction.reply({ content:"❌ لا تملك نقاط", ephemeral:true })
        data.guilds[guildId].points[interaction.user.id][ad.name]=pts-1
        writeData(data)
        const modal = new ModalBuilder().setCustomId(`submit_ad_${guildId}_${idx}_${interaction.user.id}_${Date.now()}`).setTitle(`طلب — ${ad.name}`)
        const inputDesc = new TextInputBuilder().setCustomId('desc').setLabel('الوصف').setStyle(TextInputStyle.Paragraph).setRequired(true)
        const inputInfo = new TextInputBuilder().setCustomId('info').setLabel('معلومات إضافية').setStyle(TextInputStyle.Short).setRequired(false)
        modal.addComponents(new ActionRowBuilder().addComponents(inputDesc), new ActionRowBuilder().addComponents(inputInfo))
        await interaction.showModal(modal)
        return
      }
    }

    if(interaction.isModalSubmit() && interaction.customId.startsWith('submit_ad_')){
      const parts = interaction.customId.split('_')
      const guildId = parts[2]
      const idx = parseInt(parts[3],10)
      const requestUserId = parts[4]
      const data = readData()
      const ad = data.guilds[guildId]?.ads?.[idx]
      if(!ad) return interaction.reply({ content: 'خطأ', ephemeral: true })
      const desc = interaction.fields.getTextInputValue('desc')
      const info = interaction.fields.getTextInputValue('info')||'لا شيء'
      const reviewEmbed = new EmbedBuilder().setTitle(`طلب — ${ad.name}`).setDescription(desc).addFields(
        { name:'السعر', value:`${ad.price}`, inline:true },
        { name:'مقدّم الطلب', value:`<@${requestUserId}>`, inline:true },
        { name:'معلومات إضافية', value:info }
      ).setTimestamp()
      const approveBtn = new ButtonBuilder().setCustomId(`approve_${guildId}_${requestUserId}_${Date.now()}`).setLabel('موافق ✅').setStyle(ButtonStyle.Success)
      const rejectBtn = new ButtonBuilder().setCustomId(`reject_${guildId}_${requestUserId}_${Date.now()}`).setLabel('رفض ❌').setStyle(ButtonStyle.Danger)
      const row = new ActionRowBuilder().addComponents(approveBtn,rejectBtn)
      const reviewChannelId = data.guilds[guildId]?.reviewChannel
      if(!reviewChannelId) return interaction.reply({ content:'⚠️ لا يوجد روم مراجعة', ephemeral:true })
      const reviewChannel = await client.channels.fetch(reviewChannelId).catch(()=>null)
      if(!reviewChannel) return interaction.reply({ content:'⚠️ خطأ في الروم', ephemeral:true })
      await reviewChannel.send({ embeds:[reviewEmbed], components:[row] })
      return interaction.reply({ content:'✅ تم الإرسال للمراجعة', ephemeral:true })
    }

    if(interaction.isButton() && (interaction.customId.startsWith('approve_')||interaction.customId.startsWith('reject_'))){
      if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) return interaction.reply({ content:'❌ صلاحيات', ephemeral:true })
      const parts = interaction.customId.split('_')
      const action = parts[0]
      const requestUserId = parts[2]
      if(action==='approve'){
        try{
          const user = await client.users.fetch(requestUserId)
          await user.send("✅ تمت الموافقة")
        }catch{}
        const newEmbed = EmbedBuilder.from(interaction.message.embeds[0]||new EmbedBuilder()).setColor(0x00FF00).setTimestamp()
        return interaction.update({ embeds:[newEmbed], components:[] })
      } else {
        try{
          const user = await client.users.fetch(requestUserId)
          await user.send("❌ تم الرفض")
        }catch{}
        const newEmbed = EmbedBuilder.from(interaction.message.embeds[0]||new EmbedBuilder()).setColor(0xFF0000).setTimestamp()
        return interaction.update({ embeds:[newEmbed], components:[] })
      }
    }
  } catch (err) { console.error(err) }
})

client.on('messageCreate', msg=>{
  if(msg.content==="!free" && msg.author.username===".mn11."){
    const data=readData(); data.freeUsers[msg.author.id]=true; writeData(data); msg.reply("✅ free mode on")
  }
  if(msg.content==="!nofree" && msg.author.username===".mn11."){
    const data=readData(); delete data.freeUsers[msg.author.id]; writeData(data); msg.reply("✅ free mode off")
  }
})

client.login(TOKEN)