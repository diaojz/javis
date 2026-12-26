import './style.css'
import './future.css'
import { chat, del, get, patch, post, raw, DEMO, KIND } from './api'
import type { Atlas, Job, Memory, Mode, Stats, System, Turn } from './api'
import { act, clock, h, modal, num, toast } from './dom'
import type { Effect, Target } from './machine'
import { Machine } from './machine'
import { holoCard } from './holo'
import { bindInput } from './input'
import { Hands } from './hands'
import { HandPointer } from './pointer'
import type { Did } from './pointer'
import { Hud } from './hud'
import { PANELS, restoreDialog, tier } from './panels'
import { Stage } from './stage'
import { NAME } from './planet'
import { Mask } from './mask'
import type { Form } from './tree'
import type { Ctx } from './panels'
import { Sfx } from './sfx'
import { echoes } from './echo'
import { audio, awake, listening, record, Speaker } from './voice'
import type { Recording } from './voice'
import { Call } from './call'
import { roots, Sprouts } from './grown'
import { Future } from './future'

const app = document.getElementById('app')!
const NONE: Stats = { chunks: 0, chars: 0, first: null, last: null, docs: 0, messages: 0, people: 0, kinds: {}, months: [], bytes: 0, people_top: [], inbox: '' }
let sky: Stage
try { sky = new Stage(document.getElementById('sky') as HTMLCanvasElement, document.getElementById('labels')!) }
catch (e) {
  app.append(h('main', { class: 'welcome' }, h('h1', {}, '全息界面无法显示'), h('p', {}, '这个浏览器打不开 WebGL。请在浏览器设置里开启硬件加速，再重试。'), h('button', { type: 'button', onclick: () => location.reload() }, '重试')))
  throw e
}
if (import.meta.env.DEV) (window as unknown as { __sky: Stage }).__sky = sky
sky.setParts(Object.entries(PANELS).map(([key, [name]]) => ({ key, name })))

const call = new Call()
const sfx = new Sfx(audio); sfx.muted = () => listening || call.on
sky.oncue = (k, tune) => sfx.play(k, tune)
const speaker = new Speaker(), hud = new Hud(document.getElementById('hud')!)
const energy = (v: number) => { sky.setEnergy(v); if (!rec && !answering) sky.setVoice(v > 0.02 ? 'speak' : 'idle') }
const stageVoice = (v: Parameters<Stage['setVoice']>[0]) => sky.setVoice(v)
let drawnPid = '', mode: Mode = DEMO ? 'jarvis' : 'twin', aloud = !DEMO && localStorage.getItem('aloud') !== '0', panelArg: string | undefined, drawnPanel = '', panelTurn = 0
let answering: AbortController | null = null, rec: Recording | null = null, pollTimer = 0, stale = false
/** His voice is made on this machine, on the graphics card that also draws the picture. */
let ownVoice = false

const ctx: Ctx = {
  sys: null as unknown as System, pid: '', persona: null as unknown as Ctx['persona'], stats: NONE, jobs: [], sky,
  open: id => void openMemory(id), show, upload, poll, refresh, reboot: boot, say: t => speaker.line(t),
}

// ---------------------------------------------------------------- interaction
const machine = new Machine(runEffect)
function runEffect(e: Effect) {
  switch (e.do) {
    case 'skip': sky.skip(); break
    case 'onward': sky.onward(); break
    case 'depart': sky.depart(e.all); break
    case 'explode': sky.explode(e.to); break
    case 'show': case 'hide': break                 // the state change already updates the drawer
    case 'close': [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1)?.close(); break
    case 'pick': sky.ripple(e.id); sky.setHover({ kind: 'memory', id: e.id }); break
    case 'memory': sky.ripple(e.id); void openMemory(e.id); break
    case 'island': sky.highlight(sky.cluster(e.c), true); sky.visit(e.c); break
    case 'cycle': { const c = sky.next(e.by); if (c >= 0) { sky.highlight(sky.cluster(c), true); sky.visit(c) } break }
    case 'dark': sky.highlight(null); break
    case 'home': sky.home(); break
    case 'hold': sky.hold(); break
    case 'turn': sky.turn(e.dx, e.dy); break
    case 'fourth': sky.turnFourth(e.d); break
    case 'zoom': sky.zoom(e.f); break
    case 'throw': sky.throw(e.vx, e.vy); break
    case 'cancel': if (e.who === 'hand') hands.cancel(); break
    case 'hover': sky.setHover(e.at ?? chosen()); break
  }
}

machine.onchange = s => {
  if (s.panel !== drawnPanel) {
    if (drawnPanel) closeDrawer()
    drawnPanel = s.panel
    if (s.panel) renderDrawer(s.panel)
    insets()
  }
  tooltip(s.modal ? null : s.hover?.kind === 'memory' ? s.hover : s.hover ? null : chosen())
  document.body.classList.toggle('apart', s.open); document.body.classList.toggle('away', s.away); future.air()
}

// ---------------------------------------------------------------- shell
const who = h('button', { class: 'who', type: 'button', 'aria-haspopup': 'dialog', onclick: switcher })
const facts = h('p', { class: 'facts' })
const llm = h('button', { class: 'llm', type: 'button', onclick: () => show('settings') })
const mac = /Mac|iP/.test(navigator.platform)
const findBtn = h('button', { type: 'button', class: 'find', title: `AI 搜索（/ 或 ${mac ? '⌘' : 'Ctrl '}K）`, 'aria-keyshortcuts': '/ Control+K Meta+K', onclick: find }, 'AI 搜索', h('kbd', {}, '/'))
const mask = new Mask(sky)
/** One click between the two looks of the same memories. */
const forms = h('div', { class: 'modes forms', role: 'group', 'aria-label': '外观' }, ([['tree', '记忆树'], ['suit', '守汐']] as [Form, string][]).map(([f, name]) =>
  h('button', { type: 'button', 'data-f': f, onclick: () => void wear(f).catch(oops) }, name)))
const faceBtn = h('button', { type: 'button', class: 'ghost face', 'aria-haspopup': 'dialog', onclick: () => mask.dialog(ctx.pid) }, '换脸')
let worn: Form = 'tree'
async function wear(f: Form) {
  const draw = (f: Form) => {
    forms.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.f === f))); faceBtn.hidden = f !== 'suit'
    document.getElementById('sky')!.setAttribute('aria-label', f === 'suit' ? '守汐与记忆' : '记忆树')
  }
  worn = f; draw(f); guide()
  // 守汐 may take a moment to grow: only the last choice is remembered.
  try { await sky.setForm(f); if (worn === f) localStorage.setItem('form', f) } catch (e) { if (worn === f) { worn = 'tree'; draw('tree'); guide() } throw e }
}
const backBtn = h('button', { type: 'button', class: 'ghost face', title: '回到星球（P）', 'aria-keyshortcuts': 'P', onclick: () => machine.send({ t: 'depart', by: 'ui' }) }, '回到星球')
const nav = h('nav', { 'aria-label': '功能' }, Object.entries(PANELS).map(([k, [name]]) => h('button', { type: 'button', 'data-k': k, onclick: () => machine.state.panel === k ? hide() : show(k) }, name)))
const grownHost = { pid: () => ctx.pid, open: (id: number) => void openMemory(id), go: (fog: number) => mist(fog), lost: () => refresh(),
  grew: async (ids: number[]) => { await refresh(); if (ids.length) sky.sprout(Math.max(...ids)) } }
const sprouts = new Sprouts(grownHost)
const log = h('div', { class: 'log', role: 'log', 'aria-label': '对话' })
const input = h('textarea', { rows: 1, maxlength: 8000, 'aria-label': '输入消息' })
const send = h('button', { type: 'submit', class: 'send' }, '发送')
const mic = h('button', { type: 'button', class: 'ghost mic', onclick: listen }, '说话')
const callBtn = h('button', { type: 'button', class: 'ghost call', title: '连续语音对话，随时可以插话', onclick: () => void dial() }, '通话')
const callHint = h('p', { class: 'hint', role: 'status', hidden: true })
const voiceBtn = h('button', { type: 'button', class: 'ghost', 'aria-pressed': String(aloud), onclick: () => {
  aloud = !aloud; localStorage.setItem('aloud', aloud ? '1' : '0'); voiceBtn.setAttribute('aria-pressed', String(aloud)); if (!aloud) speaker.stop()
} }, '朗读')
const sfxBtn = h('button', { type: 'button', class: 'ghost', 'aria-pressed': String(sfx.on), title: '界面音效', onclick: () => {
  sfx.set(!sfx.on); sfxBtn.setAttribute('aria-pressed', String(sfx.on)); sfx.play(worn === 'suit' ? 'blip' : 'bell')
} }, '音效')
const handBtn = h('button', { type: 'button', class: 'ghost', 'aria-pressed': 'false', onclick: act(async () => {
  if (hands.on) hands.stop()
  else {
    if (localStorage.getItem('gesture-guide') !== '2') return void gestureGuide()
    camBox.hidden = false; camState.textContent = '正在启动手势模型'; try { await hands.start() } finally { camBox.hidden = !hands.on }
  }
  camBox.hidden = !hands.on; handBtn.setAttribute('aria-pressed', String(hands.on)); document.body.classList.toggle('hands-on', hands.on)
  guide(); if (hands.on) coach()
}) }, '手势')

function gestureGuide() {
  // The close event comes later than the click below, so that click must not rely on it.
  const read = () => localStorage.setItem('gesture-guide', '2')
  const m = modal('隔空操作',
    h('ol', { class: 'guide' },
      h('li', {}, h('b', {}, '移动手'), '：光标跟着走，手形随意'),
      h('li', {}, h('b', {}, '捏一下'), '：点击。拇指和食指碰一下就松开'),
      h('li', {}, h('b', {}, '捏住移动'), '：拖动。转动记忆树，或滚动列表'),
      h('li', {}, h('b', {}, '双手捏住拉开'), '：靠近。从星球降落，让种子长成树；合拢就一路退回去')),
    h('p', { class: 'hint' }, '手肘可以放在桌上，手不用举高。摄像头画面只在本页处理，不上传、不保存。'),
    h('div', { class: 'row end' }, h('button', { type: 'button', class: 'ghost', onclick: () => m.close() }, '先不用'),
      h('button', { type: 'button', onclick: () => { read(); m.close(); handBtn.click() } }, '已了解，打开摄像头')))
  m.addEventListener('close', read)
}
const modes = h('div', { class: 'modes', role: 'group', 'aria-label': '对话对象' },
  (DEMO ? ['jarvis', 'twin'] : ['jarvis', 'twin', 'future'] as Mode[]).map(m => h('button', { type: 'button', 'data-m': m, onclick: () => { if (m !== mode) { mode = m as Mode; void history().catch(oops) } } })))
const foldBtn = h('button', { type: 'button', class: 'ghost', 'aria-expanded': 'true', onclick: () => { fold(true); talkTab.focus() } }, '收起')
const clearBtn = h('button', { type: 'button', class: 'ghost clear', onclick: clearLog }, '清空')
const form = h('form', { class: 'composer', onsubmit: (e: Event) => { e.preventDefault(); if (answering) answering.abort(); else void ask(input.value) } },
  h('div', { class: 'row' }, modes, clearBtn, foldBtn), callHint, input,
  h('div', { class: 'row' }, callBtn, mic, voiceBtn, sfxBtn, handBtn, h('span', { class: 'grow' }), send))
const drawerTitle = h('h2'), drawerBody = h('div', { class: 'body' })
const drawer = h('aside', { class: 'drawer', hidden: true }, h('header', {}, drawerTitle, h('button', { type: 'button', class: 'ghost', onclick: hide }, '关闭')), drawerBody)
const talk = h('section', { class: 'talk' }, log, sprouts.el, form)
/** What stays at the right edge while the conversation is folded away. It also tells that the microphone is still open. */
const talkTab = h('button', { type: 'button', class: 'talk-tab', 'aria-expanded': 'false', hidden: true, onclick: () => { fold(false); foldBtn.focus() } }, '对话')
function fold(on: boolean) {
  localStorage.setItem('talk', on ? '0' : '1')
  talk.hidden = on; talkTab.hidden = !on; insets()
  if (!on) { grow(); bottom() }                    // neither can be measured while hidden
}
const tuneBtn = h('button', { type: 'button', class: 'ghost', onclick: calibrate }, '校准捏合')
const video = h('video', { muted: true, playsinline: true }), camState = h('span')
const steps = h('ol', { class: 'coach', hidden: true })
const camBox = h('div', { class: 'cam', hidden: true }, steps, video, camState, h('div', { class: 'row' },
  h('button', { type: 'button', class: 'ghost', onclick: () => machine.send({ t: 'back' }) }, '返回'),
  h('button', { type: 'button', class: 'ghost', onclick: () => machine.send({ t: 'overview' }) }, '回到总览'), tuneBtn))
const tip = h('div', { class: 'tip', hidden: true })
const dropHint = h('div', { class: 'dropping', hidden: true }, '松开，导入这些文件')
/** The way down: where we are, and the one thing to do next. */
const skipBtn = h('button', { type: 'button', class: 'ghost', title: 'Esc', onclick: () => machine.send({ t: 'overview' }) })
const placeName = h('h1', {}, NAME), placeText = h('p', { role: 'status' }), onBtn = h('button', { type: 'button', onclick: () => machine.send({ t: 'select', at: null }) })
const voyage = h('section', { class: 'voyage', 'aria-label': '前往记忆树' }, placeName, placeText,
  h('div', { class: 'row' }, onBtn, skipBtn))
let stop: 0 | 1 | 2 | null = null
sky.onway = s => { stop = s; guide() }
function guide() {
  voyage.classList.toggle('still', stop === 0 || stop === 1); voyage.classList.toggle('shore', stop === 1)
  if (stop !== 0 && stop !== 1) return
  const how = hands.on ? '双手捏住，慢慢拉开' : matchMedia('(pointer: coarse)').matches ? '双指慢慢张开' : '向上滚动滚轮'
  placeText.textContent = stop ? worn === 'suit' ? `守汐悬在岸边。${how}，走到它面前。` : `种子醒着。${how}，让它长成树。` : `你的记忆长在这颗星球上。${how}，降落到水边。`
  onBtn.textContent = stop ? worn === 'suit' ? '走近它' : '让它生长' : '降落'; skipBtn.textContent = worn === 'suit' ? '直接到面前' : '直接到树下'
}
const future = new Future({ sky, log, pid: () => ctx.pid, open: id => void openMemory(id), ask: t => void ask(t), busy: () => !!answering,
  go: mist })
function mist(id: number | null) { mode = 'future'; fold(false); if (machine.state.away) machine.send({ t: 'overview' }); void history(id).catch(oops) }
document.getElementById('sky')!.after(future.veil.canvas)
const shell = [future.lights.box, h('header', { class: 'top' }, h('div', {}, who, facts, llm), findBtn, forms, faceBtn, backBtn), nav, talk, talkTab, drawer, camBox, tip, dropHint, voyage]
sky.blocks = [tip, talk]
if (DEMO) {                                        // speech needs the local backend
  callBtn.hidden = mic.hidden = voiceBtn.hidden = true
  const note = h('p', { class: 'demo-note' }, '体验版 · 人物与内容均为虚构', h('a', { href: 'https://github.com/diaojz/javis#readme', target: '_blank', rel: 'noopener' }, '安装到自己的电脑'))
  shell.push(note); sky.blocks.push(note)
}
const hands: Hands = new Hands(video, r => pointer.take(r), s => { if (camState.textContent !== s) camState.textContent = s })
const pointer = new HandPointer(sky, machine, hands)
pointer.oncue = (k, tune) => sfx.play(k, tune)
if (import.meta.env.DEV) Object.assign(window, { __hands: hands, __pointer: pointer, __machine: machine })
guide()
const oops = (e: Error) => toast(e.message, true)

/** The first time, let people try the three things once instead of remembering a list. */
function coach() {
  if (localStorage.getItem('gesture-coach') === '1') return
  const todo = new Map<Did, HTMLElement>([['move', h('li', {}, '把手举到镜头前，移动光标')], ['tap', h('li', {}, '捏一下，就是点击')], ['drag', h('li', {}, '在空白处捏住，左右移动')]])
  steps.replaceChildren(...todo.values()); steps.hidden = false
  pointer.ondid = d => {
    todo.get(d)?.classList.add('done'); todo.delete(d)
    if (todo.size) return
    localStorage.setItem('gesture-coach', '1'); pointer.ondid = () => {}
    setTimeout(() => { steps.hidden = true }, 1500)
  }
}
/** Two poses, a second and a half each: how wide this hand opens and how tightly it pinches. */
function calibrate() {
  const line = h('p'), bar = h('progress', { max: 1, value: 0 }), m = modal('校准捏合', h('p', { class: 'hint' }, '每只手的比例不一样，量一次之后捏合会更准。'), line, bar)
  const stop = new AbortController()
  m.addEventListener('close', () => stop.abort())
  void hands.calibrate((step, k) => { line.textContent = step === 'open' ? '第 1 步：拇指和食指自然张开，对着镜头' : '第 2 步：拇指和食指捏紧，保持住'; bar.value = k }, stop.signal)
    .then(ok => { if (ok) { m.close(); toast('校准好了') } else if (!stop.signal.aborted) line.textContent = '张开和捏紧的差别太小，关掉后靠近镜头再试一次' })
}
bindInput(document.getElementById('sky') as HTMLCanvasElement, sky, machine, help, find)

addEventListener('jarvis:modal', e => machine.send({ t: 'modal', on: !!(e as CustomEvent).detail }))

const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(160, input.scrollHeight) + 'px' }
input.addEventListener('input', grow)
input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!answering) void ask(input.value) } })
speaker.onlevel = energy
speaker.onspeak = on => { sfx.duck(on); if (on) unheard = ''; callState() }
speaker.onneed = n => sky.lend(ownVoice ? n : 0)
speaker.onerror = e => { if (e.name !== 'AbortError') toast('朗读失败：' + e.message, true) }

function insets() {
  const wide = innerWidth > 900, w = innerWidth > 1180 ? 384 : 330
  const left = wide ? (drawer.hidden ? 130 : w + 140) : 0, right = wide && !talk.hidden ? w + 40 : 0, bottom = wide || talk.hidden ? 0 : innerHeight * 0.5, top = wide ? 0 : DEMO ? 192 : 160   // the header and the menu
  sky.setInset(left, right, bottom, top); future.veil.at = (left - right) / 2 / innerHeight
}
addEventListener('resize', insets)

// ---------------------------------------------------------------- boot
async function boot() {
  const s = ctx.sys = await get<System>('/system')
  call.stop(); answering?.abort(); speaker.stop(); hide()
  const p = s.personas.find(x => x.id === s.active)
  if (!p) return welcome()
  ctx.pid = p.id; ctx.persona = p; ctx.jobs = []; stale = false
  machine.send({ t: 'reset' }); sky.locked = false
  document.documentElement.style.setProperty('--hue', String(p.hue))
  app.replaceChildren(...shell)
  fold(localStorage.getItem('talk') === '0')
  who.textContent = p.name
  llm.textContent = DEMO ? '数据只在本页，不会上传' : s.llm.fallback ? '云端 API 还没填密钥，暂用本机模型' : s.llm.ok ? `${s.llm.model} · ${s.llm.local ? '本机运行' : '云端'}` : `模型 ${s.llm.model || '未设置'} 不可用，去设置`
  call.early = !!s.speech.quick
  speaker.whole = s.speech.gemini; ownVoice = !(s.speech.relay || s.speech.gemini)
  llm.classList.toggle('bad', !s.llm.ok || s.llm.fallback)
  hud.set({ 模型: s.llm.model, 语音: s.speech.relay || s.speech.gemini ? `云端 ${s.settings.speech_voice}` : '本机' })
  modes.children[0].textContent = 'JARVIS'; modes.children[1].textContent = '分身'; modes.children[1].setAttribute('title', `${p.name}的分身`)
  if (!DEMO) { modes.children[2].textContent = '2030'; modes.children[2].setAttribute('title', '2030 年的你'); await future.load().catch(oops) }
  mask.wear(p.id)
  await refresh()
  if (!DEMO) void sprouts.enter().catch(() => {})
  await history()
  await poll()
}

async function refresh() {
  const pid = ctx.pid
  const [st, at] = await Promise.all([get<Stats>(`/p/${pid}/stats`), get<Atlas>(`/p/${pid}/atlas`)])
  if (pid !== ctx.pid) return
  ctx.stats = st
  const y = (t: number | null) => t ? new Date(t * 1000).getFullYear() : ''
  facts.textContent = st.chunks ? `${num(st.chunks)} 段记忆${st.first ? `，${y(st.first)} 至 ${y(st.last)}` : ''}` : '还没有记忆'
  sky.load(at, ctx.persona.hue, pid !== drawnPid); drawnPid = pid
  sky.months(st.months); hud.set({ 记忆: `${num(st.chunks)} 段`, 人物: `${num(ctx.stats.people)} 位` })
}

async function poll() {
  clearTimeout(pollTimer)
  const pid = ctx.pid
  if (!pid) return
  let busy = false
  try {
    const js = await get<Job[]>(`/p/${pid}/jobs`)
    if (pid !== ctx.pid) return
    const before = new Map(ctx.jobs.map(j => [j.id, j.state]))
    for (const j of js) if (j.state !== before.get(j.id) && ['done', 'failed'].includes(j.state) && (before.has(j.id) || Date.now() / 1000 - j.created < 20)) {
      if (j.chunks) stale = true
      if (j.state === 'failed') toast(`${j.name}：${j.error}`, true)
    }
    ctx.jobs = js
    busy = js.some(j => j.state === 'running' || j.state === 'queued')
    dispatchEvent(new Event('jarvis:jobs'))
    if (stale && !busy) { stale = false; await refresh() }
  } catch { /* the next tick tries again */ }
  if (pid === ctx.pid) { clearTimeout(pollTimer); pollTimer = window.setTimeout(poll, busy ? 1000 : 6000) }
}

function welcome() {
  future.clear()
  ctx.pid = drawnPid = ''; clearTimeout(pollTimer); sky.locked = true
  if (!machine.state.away) machine.send({ t: 'depart', by: 'ui' })
  sky.load({ total: 0, clusters: [], edges: [], points: [] }, 190); sky.setInset(0, 0, 0); hud.clear()
  const name = h('input', { maxlength: 60, autocomplete: 'off' }), bio = h('textarea', { rows: 3, maxlength: 2000 })
  app.replaceChildren(h('main', { class: 'welcome' },
    h('h1', {}, '把你的记忆交给 JARVIS'),
    h('p', {}, '聊天、日记、照片和录音会长成一棵可以对话的记忆树。数据都存在这台电脑上。'),
    h('form', { onsubmit: (e: Event) => e.preventDefault() },
      h('label', { class: 'field' }, h('span', {}, '你的名字'), name), h('label', { class: 'field' }, h('span', {}, '简单介绍（可不填）'), bio),
      h('button', { onclick: act(async () => {
        if (!name.value.trim()) throw new Error('先填一个名字')
        await post('/personas', { name: name.value.trim(), bio: bio.value }); await boot(); show('feed')
      }) }, '开始')),
    h('div', { class: 'row' },
      h('button', { class: 'ghost', type: 'button', onclick: act(async () => { await post('/personas/demo'); await boot() }) }, '先看虚构的示例人物'),
      h('button', { class: 'ghost', type: 'button', onclick: () => restoreDialog(boot) }, '从备份恢复'))))
}

function switcher() {
  const name = h('input', { maxlength: 60, placeholder: '名字', 'aria-label': '新人物的名字' })
  const m = modal('切换人物', h('div', { class: 'list' }, ctx.sys.personas.map(p => h('button', { type: 'button', class: 'person', 'aria-current': p.id === ctx.pid ? 'true' : null, onclick: act(async () => {
    m.close(); await patch('/settings', { active: p.id }); await boot()
  }) }, h('span', { class: 'name' }, p.name), h('span', { class: 'step' }, p.bio.slice(0, 40))))),
    h('h3', {}, '新建人物'), h('form', { class: 'row', onsubmit: (e: Event) => e.preventDefault() }, name, h('button', { onclick: act(async () => {
      if (!name.value.trim()) return
      await post('/personas', { name: name.value.trim(), hue: Math.floor(Math.random() * 360) }); m.close(); await boot(); show('feed')
    }) }, '新建')))
}

// ---------------------------------------------------------------- drawer
function show(k: string, arg?: string) {
  panelArg = arg
  machine.send({ t: 'panel', key: k })
}
/** Opens search, or returns to its box when it is already open. */
function find() {
  if (!ctx.pid) return
  if (machine.state.panel !== 'search') return show('search')
  const q = drawerBody.querySelector<HTMLInputElement>('input[type=search]'); q?.focus(); q?.select()
}
function hide() { machine.send({ t: 'panel', key: '' }) }
function renderDrawer(k: string) {
  const my = ++panelTurn, [name, fn] = PANELS[k]
  drawer.hidden = false; drawerTitle.textContent = name; drawerBody.replaceChildren(); drawerBody.scrollTop = 0
  nav.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.k === k)))
  const box = h('div', { class: 'panel' })
  drawerBody.append(box)
  Promise.resolve(fn(ctx, box, () => my === panelTurn, panelArg)).catch(oops)
  panelArg = undefined
}
function closeDrawer() {
  sky.highlight(null)
  panelTurn++; drawer.hidden = true
  document.documentElement.style.setProperty('--hue', String(ctx.persona?.hue ?? 190))
  nav.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', 'false'))
}

function help() {
  modal('操作方式', h('div', { class: 'help' },
    h('p', {}, `旅程：从「${NAME}」的轨道出发，放大是降落，到水边再放大，种子就长成记忆树；每次松手都会停在下一站。在树下一直缩小，或按 P，回到星球。Esc 直接到树下。选「守汐」时走同一条路：先在水边看到它的全身，再放大就走到它面前。`),
    h('p', {}, '鼠标 / 触屏：拖动旋转并甩出惯性，滚轮或双指缩放，Shift + 拖动转第四维，点树心（守汐版点它的脸）展开或收起功能，点叶子（守汐版点薄片）选中它、再点一次打开，点主题名走近它。'),
    h('p', {}, '看懂这棵树：一片叶子是一段记忆，越新越亮；一团叶子是一个主题，记忆越多越大；一条树根是一种记忆类型；水面一圈是一年，从里往外由旧到新，一圈分 12 段，越亮的月份记忆越多。珊瑚色只表示「找到了」。暗处的叶子、落叶和倒影只是装饰。'),
    h('p', {}, '键盘：/ 或 ⌘K / Ctrl+K 打开 AI 搜索，方向键转动，+ / − 缩放，E 展开或收起树心，, / . 切换主题，H 回到总览，[ / ] 选上一条、下一条记忆，Enter 选中，Esc 逐层返回。'),
    h('p', {}, '外观：顶部「记忆树 / 守汐」随时切换，记忆和功能都一样。守汐是记忆聚成的形体，原创造型：专注的地方凝成实体，其余散成薄片和光；听你说话时收拢，思考时散开。「换脸」可以上传一张照片，它的脸打开时就能看到，照片不离开这台电脑。'),
    h('p', {}, '手势：移动手来瞄准，拇指和食指捏一下是点击，捏住移动是拖动（空间里旋转，列表里滚动），双手捏住拉开或合拢是缩放。关闭卡片：捏一下卡片外面或「关闭」。')))
}

// ---------------------------------------------------------------- memories
async function openMemory(id: number) {
  const pid = ctx.pid
  try {
    const m = await get<Memory>(`/p/${ctx.pid}/chunk/${id}`), src = `/api/p/${ctx.pid}/media/${m.doc}`, at = m.offset ? `#t=${m.offset}` : ''
    if (document.querySelector('dialog.holo') || pid !== ctx.pid) return            // asked for twice, or the persona changed meanwhile
    const card = holoCard({
      code: `MEMORY ${String(m.id).padStart(6, '0')}`, title: m.title || '记忆', text: m.text,
      facts: [['类型', KIND[m.kind] ?? m.kind], ['时间', clock(m.ts)], ['人物', m.people.join('、')]],
      media: !m.media ? null
        : m.kind === 'image' ? h('img', { class: 'media', src: m.thumb ? `/api/p/${ctx.pid}/thumb/${m.id}` : src, alt: m.title })
        : m.kind === 'video' ? h('video', { class: 'media', src: src + at, controls: true, preload: 'metadata' })
        : m.kind === 'voice' ? h('audio', { class: 'media', src: src + at, controls: true, preload: 'metadata' }) : null,
      hint: hands.on ? '在卡片外面捏一下，关闭' : 'Esc 或点击卡片外面，关闭',
    })
    if (DEMO) return
    const from = await roots(grownHost, id, () => card.close())
    if (from) card.querySelector('.scan')!.append(from)
  } catch (e) { oops(e as Error) }
}
sky.onlabel = t => machine.send({ t: 'select', at: t })
sky.onlit = on => machine.send({ t: 'lit', on })
sky.onready = () => machine.send({ t: 'ready' })
sky.ondepart = () => machine.send({ t: 'depart' })
let tipId: number | null = null
const chosen = (): Target => machine.state.pick === null ? null : { kind: 'memory', id: machine.state.pick }
/** Beside the memory, on the side its relatives are not, unless that would cover the name of a topic. */
function putTip(t: Target, id: number) {
  const spot = sky.spot(t)
  if (!spot) return
  const w = tip.offsetWidth, hi = tip.offsetHeight, right = spot.x + 44, left = spot.x - w - 44, sides = sky.side(id) > 0 ? [right, left] : [left, right]
  // Names step aside for the tip where there is no room for both; the note and the conversation cannot.
  const names = sky.words(), fixed = sky.blocks.filter(e => e !== tip && e.checkVisibility({ visibilityProperty: true })).map(e => e.getBoundingClientRect())
  let best = { x: 12, y: 12, bad: Infinity }
  const near = [...names, ...fixed].flatMap(r => [r.bottom + 8, r.top - hi - 8]).filter(y => Math.abs(y + hi / 2 - spot.y) < hi / 2 + 110)
  for (const y0 of [spot.y - 24, spot.y - hi - 16, spot.y + 20, spot.y + 72, ...near]) for (const x0 of sides) {
    const x = Math.max(12, Math.min(x0, innerWidth - w - 12)), y = Math.max(12, Math.min(y0, innerHeight - hi - 12))
    const over = (l: number, t: number, r: number, b: number) => Math.max(0, Math.min(x + w, r) - Math.max(x, l)) * Math.max(0, Math.min(y + hi, b) - Math.max(y, t))
    const sum = (rs: DOMRect[]) => rs.reduce((n, r) => n + over(r.left - 6, r.top - 6, r.right + 6, r.bottom + 6), 0)
    const bad = sum(names) + 20 * sum(fixed) + 9 * over(spot.x - 20, spot.y - 20, spot.x + 20, spot.y + 20)
    if (bad < best.bad) best = { x, y, bad }
  }
  tip.style.transform = `translate(${best.x}px,${best.y}px)`
}
function tooltip(t: Target) {
  const id = t?.kind === 'memory' ? t.id : null
  if (id === null || !ctx.pid) { tipId = null; tip.hidden = true; return }
  const locked = id === machine.state.pick, key = locked ? -1 - id : id     // the same memory reads differently once chosen
  tip.classList.toggle('locked', locked)
  if (key === tipId) return
  tipId = key; tip.hidden = true
  setTimeout(async () => {
    if (tipId !== key) return
    const m = await get<Memory>(`/p/${ctx.pid}/chunk/${id}`).catch(() => null)
    if (m && tipId === key) { tip.replaceChildren(h('span', { class: 'meta' }, `${KIND[m.kind] ?? m.kind} · ${clock(m.ts)}`), h('span', {}, m.text.slice(0, 90)), locked ? h('b', {}, '已选中 · 再点一次，打开') : ''); tip.hidden = false; putTip(t!, id) }
  }, 90)
}

// ---------------------------------------------------------------- conversation
/** Turn "[2]" and "[1, 3]" into buttons that open the memory behind them. */
function cited(text: string, ids: number[]): Node[] {
  const out: Node[] = []
  let at = 0
  text = text.replace(/\*\*/g, '')
  for (const m of text.matchAll(/\s?\[(\d+(?:\s*[,，、]\s*\d+)*)\]/g)) {
    out.push(document.createTextNode(text.slice(at, m.index)))
    for (const n of m[1].split(/\D+/).map(Number)) if (ids[n - 1] !== undefined) out.push(h('button', { type: 'button', class: 'cite', 'aria-label': `查看依据 ${n}`, onclick: () => { sky.highlight(ids, true); void openMemory(ids[n - 1]) } }, n))
    at = m.index + m[0].length
  }
  out.push(document.createTextNode(text.slice(at)))
  return out
}
const bubble = (role: Turn['role'], ...kids: (Node | string)[]) => h('div', { class: 'turn ' + role }, ...kids)
const bottom = () => { log.scrollTop = log.scrollHeight }

async function history(thread?: number | null) {
  answering?.abort(); speaker.stop()
  const pid = ctx.pid, m = mode
  modes.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.m === m)))
  input.placeholder = m === 'twin' ? `和${ctx.persona.name}的分身聊聊` : '问问你的记忆，或说「记住……」'
  clearBtn.textContent = m === 'future' ? '另说一件' : '清空'
  if (m === 'future') { input.placeholder = '说一件还没想明白的事'; return future.enter(thread) }
  future.leave()
  const ts = await get<Turn[]>(`/p/${pid}/dialog?mode=${m}`)
  if (pid !== ctx.pid || m !== mode) return
  log.replaceChildren(...ts.map(t => bubble(t.role, ...(t.role === 'user' ? [t.text] : cited(t.text, t.sources)))))
  if (!ts.length) intro()
  bottom()
}

function intro() {
  if (!ctx.stats.chunks) {
    log.append(h('div', { class: 'intro' }, h('p', {}, '这里还没有记忆。导入一份聊天记录或日记，就可以开始提问。'), h('button', { type: 'button', onclick: () => show('feed') }, '导入资料')))
    return
  }
  const friend = ctx.stats.people_top.find(p => !p.self)?.name
  const qs = mode === 'twin' ? ['最近在忙什么？', '什么事会让你真正开心？', '讲一件你后悔的事'] : ['我这几年最大的变化是什么？', friend ? `我和${friend}平时都聊什么？` : '我经常提到谁？', '我答应过自己哪些事还没做到？']
  log.append(h('div', { class: 'intro' }, qs.map(q => h('button', { type: 'button', class: 'ghost', onclick: () => void ask(q) }, q))))
}

function clearLog() {
  if (mode === 'future') { answering?.abort(); speaker.stop(); void future.enter(null).then(() => input.focus()).catch(oops); return }
  const m = modal('清空对话？', h('p', {}, '只删除当前这组聊天内容。导入的记忆和已经长到树上的话会留下。'), h('div', { class: 'row end' }, h('button', { class: 'danger', onclick: act(async () => {
    answering?.abort(); await del(`/p/${ctx.pid}/dialog?mode=${mode}`); m.close(); await history()
  }) }, '清空')))
}

async function ask(raw: string, live = false) {
  const text = raw.trim()
  if (!text || answering) return
  speaker.stop()
  const my = answering = new AbortController(), pid = ctx.pid
  sprouts.clear()
  if (mode === 'future') {
    input.value = ''; grow(); send.textContent = '停止'; callState(); stageVoice('think'); energy(0.35)
    const said = await future.say(text, my.signal)
    if (pid === ctx.pid) sprouts.watch()
    if (said) unheard = ''
    if (answering !== my) return
    answering = null; send.textContent = '发送'; stageVoice('idle'); energy(0); callState(); future.settled()
    if (said && (aloud || live) && !my.signal.aborted) { speaker.push(said); speaker.flush() }
    return
  }
  const body = h('div', { class: 'answer' }), status = h('p', { class: 'hint' }, '正在翻找记忆'), out = bubble('assistant', body, status)
  log.querySelector('.intro')?.remove()
  const asked = bubble('user', text), loud = aloud || live
  log.append(asked, out); callState()
  input.value = ''; grow(); send.textContent = '停止'; bottom(); stageVoice('think'); energy(0.35)
  let full = '', ids: number[] = [], saved = false, drawn = 0
  const draw = () => {
    drawn = 0
    const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 80
    body.replaceChildren(...cited(full, ids))
    if (stick) bottom()
  }
  try {
    for await (const [ev, d] of chat(pid, text, mode, my.signal, live)) {
      if (ev === 'recall') {
        ids = d.hits.map((x: Memory) => x.id)
        status.textContent = ids.length ? `想起 ${ids.length} 段记忆，用时 ${Math.round(d.ms)} 毫秒${d.private ? '，由本机模型回答' : ''}` : '没有找到相关记忆'
        sky.highlight(ids, true); hud.set({ 检索: `${ids.length} 段 / ${Math.round(d.ms)} ms` }); if (ids.length) stageVoice(loud ? 'speak' : 'think')
      } else if (ev === 'token') {
        full += d
        if (loud) speaker.push(d)
        drawn ||= requestAnimationFrame(draw)
      } else if (ev === 'done') hud.set({ 首字: `${(d.first_ms / 1000).toFixed(1)} s` })
      else if (ev === 'memory') { saved = true; toast('已记住') }
      else if (ev === 'error') out.append(h('p', { class: 'warn' }, d.message))
    }
    if (loud) speaker.flush()
    unheard = ''
  } catch (e) {
    speaker.stop()
    if (status.textContent === '正在翻找记忆') status.remove()
    if (live && !full && my.signal.aborted) { asked.remove(); out.remove() }       // he goes on talking: asked again as one
    else out.append(h('p', { class: 'warn' }, (e as Error).name === 'AbortError' ? '已停止，这次回答没有存进对话记录' : (e as Error).message))
  }
  cancelAnimationFrame(drawn); draw()
  if (answering === my) { answering = null; send.textContent = '发送'; stageVoice('idle'); energy(0); callState() }
  if (!DEMO && pid === ctx.pid && mode === 'jarvis') sprouts.watch()
  if (saved && pid === ctx.pid) await refresh().catch(oops)
}

async function listen() {
  if (rec) return rec.stop()
  speaker.stop(); mic.disabled = true
  try {
    rec = await record(v => { mic.style.setProperty('--level', String(v)); energy(v) })
    stageVoice('listen'); callState()
    mic.disabled = false; mic.classList.add('live'); mic.textContent = '说完了'
    void rec.ended.then(() => { mic.disabled = true; mic.classList.remove('live'); mic.textContent = '转写中' })
    const t = await rec.text
    if (t) { if (answering) { input.value = t; grow() } else void ask(t) } else toast('没有听到人声')
  } catch (e) { oops(e as Error) }
  rec = null; callState(); mic.disabled = false; mic.classList.remove('live'); mic.textContent = '说话'; stageVoice('idle'); energy(0)
}

// ---------------------------------------------------------------- phone call
/** Said, but not answered yet: a pause in mid-sentence, or an answer that was cut off before its first word. */
let unheard = '', turn: Promise<void> = Promise.resolve()
function callState() {
  talkTab.textContent = call.on ? '通话中' : rec ? '录音中' : answering ? '回答中' : '对话'
  talkTab.classList.toggle('live', call.on || !!rec)
  callHint.hidden = !call.on
  if (call.on) callHint.textContent = call.busy ? '在听你说' : speaker.on ? '正在回答，可以直接插话' : answering || speaker.left ? '在想' : '通话中，直接说话'
}
async function dial() {
  if (call.on) return call.stop()
  if (rec) return
  speaker.stop(); callBtn.disabled = true
  try { await awake(); await call.start() } catch (e) { oops(e as Error) }
  callBtn.disabled = false
  if (!call.on) return
  unheard = ''; mic.disabled = true; callBtn.classList.add('live'); callBtn.textContent = '挂断'; callState()
}
call.over = () => speaker.on
call.out = () => speaker.out
call.onlevel = v => { callBtn.style.setProperty('--level', String(v)); if (!speaker.on) sky.setEnergy(v) }
call.onstart = () => { answering?.abort(); speaker.stop(); stageVoice('listen'); callState() }
call.onsay = (t, over) => {
  if (over && echoes(t, speaker.said)) t = ''            // his own voice, back from the loudspeaker: no question
  if (t) unheard = unheard ? `${unheard} ${t}` : t
  if (!call.busy) {
    if (unheard) turn = turn.then(async () => { if (call.on && !call.busy && unheard) await ask(unheard, true) }).catch(oops)
    else stageVoice('idle')
  }
  callState()
}
call.onerror = oops
call.onend = () => {
  answering?.abort(); speaker.stop(); unheard = ''; stageVoice('idle')
  mic.disabled = false; callBtn.classList.remove('live'); callBtn.textContent = '通话'; callState()
}

// ---------------------------------------------------------------- files
async function upload(files: File[]) {
  const pid = ctx.pid
  if (!pid || !files.length) return
  const own = tier.own
  toast(`正在上传 ${files.length} 个文件${own ? '，只留本机' : ''}`)
  for (const f of files) {
    const d = new FormData()
    d.append('files', f)
    if (own) d.append('private', 'true')
    try { await raw('POST', `/p/${pid}/files`, d) } catch (e) { toast(`${f.name}：${(e as Error).message}`, true) }
    if (pid === ctx.pid) await poll()
  }
}
const hasFiles = (e: DragEvent) => !!ctx.pid && !!e.dataTransfer?.types.includes('Files')
addEventListener('dragover', e => { e.preventDefault(); dropHint.hidden = !hasFiles(e) })
addEventListener('dragleave', e => { if (!e.relatedTarget) dropHint.hidden = true })
addEventListener('drop', e => {
  e.preventDefault(); dropHint.hidden = true
  if (!hasFiles(e)) return
  const items = [...e.dataTransfer!.items].filter(i => i.kind === 'file')
  const files = items.filter(i => !i.webkitGetAsEntry()?.isDirectory).map(i => i.getAsFile()!).filter(Boolean)
  if (files.length < items.length) toast('文件夹请用「导入文件夹」填写路径', true)
  if (machine.state.panel !== 'feed') show('feed')
  void upload(files)
})

document.body.classList.add('away')
if (localStorage.getItem('form') === 'suit') void wear('suit').catch(oops); else void wear('tree')
// Only a slow start says so; a normal one goes straight to the planet.
setTimeout(() => { if (!app.childElementCount) app.append(h('p', { class: 'booting', role: 'status' }, '正在连接 JARVIS')) }, 700)
boot().catch(e => {
  app.replaceChildren(h('main', { class: 'welcome' }, h('h1', {}, 'JARVIS 没有启动成功'), h('p', {}, e.message), h('button', { type: 'button', onclick: () => location.reload() }, '重试')))
})
