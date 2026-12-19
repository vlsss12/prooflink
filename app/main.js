import {
  createIcons,
  Link2,
  LayoutGrid,
  Layers,
  ShieldCheck,
  ChevronDown,
  Plus,
  ArrowUpRight,
  ArrowRight,
  CircleHelp,
  X,
  Clock3,
  LockKeyhole,
  Trash2,
  Copy,
  QrCode,
  Check,
  Download,
  FileUp,
  CalendarDays,
  ChevronRight,
  Eye,
  Info,
  CircleDashed,
  CircleCheck,
  Fingerprint,
  SlidersHorizontal,
  Archive,
  ExternalLink,
} from 'lucide'
import QR from 'qrcode'
import { sources, windows, normalize, inspect, signature, check, verifyReceipt } from './rules.js'
const icons = {
  Link2,
  LayoutGrid,
  Layers,
  ShieldCheck,
  ChevronDown,
  Plus,
  ArrowUpRight,
  ArrowRight,
  CircleHelp,
  X,
  Clock3,
  LockKeyhole,
  Trash2,
  Copy,
  QrCode,
  Check,
  Download,
  FileUp,
  CalendarDays,
  ChevronRight,
  Eye,
  Info,
  CircleDashed,
  CircleCheck,
  Fingerprint,
  SlidersHorizontal,
  Archive,
  ExternalLink,
}
const $ = (selector) => document.querySelector(selector)
const main = $('main'),
  dialog = $('dialog')
const icon = (name) => `<i data-lucide="${name}"></i>`
const render = () => createIcons({ icons })
const esc = (x) =>
  String(x)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
const date = (t) =>
  new Date(t).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
const usd = (n) => '$' + Number(n).toLocaleString('en-US')
const logo = (s) =>
  `<span class="brand ${s}" aria-hidden="true">${
    {
      binance:
        '<svg viewBox="0 0 24 24" fill="#f8bd14"><path d="M12 0 4 8l3 3 5-5 5 5 3-3zM0 12l3-3 3 3-3 3zm9 0 3-3 3 3-3 3zm9 0 3-3 3 3-3 3zM4 16l3-3 5 5 5-5 3 3-8 8z"/></svg>',
      okx: '<svg viewBox="0 0 24 24" fill="white"><path d="M0 0h8v8H0zm16 0h8v8h-8zM8 8h8v8H8zM0 16h8v8H0zm16 0h8v8h-8z"/></svg>',
      bybit: 'BYB<span>I</span>T',
      bitget:
        '<svg viewBox="0 0 24 24" fill="#27dcff"><path d="M1 6h14l-4-5h6l7 8-7 8h-6l6-7H1zm22 12H9l4 5H7l-7-8 4-4h6l-3 3h16z"/></svg>',
    }[s]
  }</span>`
const button = (a, t, c = '', extra = '') =>
  `<button type="button" data-act="${a}" class="${c}" ${extra}>${t}</button>`
const cross = button('dismiss', icon('x'), 'quiet sq', 'aria-label="Close"')
let noteTimer,
  fileVersion = 0
function toast(s) {
  $('#toast').textContent = s
  $('#toast').classList.add('on')
  clearTimeout(noteTimer)
  noteTimer = setTimeout(() => $('#toast').classList.remove('on'), 3400)
}
function modal(title, html) {
  dialog.innerHTML = `<div class="spread"><h2 id="modal-title">${title}</h2>${cross}</div>${html}`
  if (!dialog.open) dialog.showModal()
  render()
}
const online = location.protocol === 'https:'
async function api(path, data) {
  if (online) {
    const reply = await fetch('/api/workspace', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, body: data }),
    })
    const result = await reply.json()
    if (!reply.ok) throw Error(result.error || 'Workspace unavailable.')
    return result
  }
  const r = await fetch(
    '/api/' + path,
    data === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        },
  )
  const o = await r.json()
  if (!r.ok) throw Error(o.error || 'Workspace unavailable.')
  return o
}
const templates = [
  ['Trader access', 'Any one of two exchanges', 14, 1, 1000, ['binance', 'bitget']],
  ['Multi-exchange trader', 'Two exchanges required', 14, 2, 5000, ['bybit', 'bitget']],
  ['Binance spot volume', 'One volume check', 1, 1, 100, ['binance']],
  ['Trading club', 'Two of four exchanges', 30, 2, 2500, Object.keys(sources)],
]
function preset(k) {
  const [name, , days, required, value, keys] = templates[k]
  return { name, days, required, rules: keys.map((source) => ({ source, op: '>', value })) }
}
let draft = preset(0),
  config = {},
  version = 0,
  links = [],
  current,
  session,
  liveSDK,
  busy = false
function header(page) {
  const tabs = [
    ['build', 'link-2', 'Create'],
    ['requests', 'layers', 'My requests'],
    ['verify', 'shield-check', 'Verify proof'],
  ]
  $('header').innerHTML =
    `<div class="bar"><a href="#build" class="word"><img src="/icon.svg" alt="">ProofLink</a><nav>${tabs.map(([p, i, t]) => `<a href="#${p}" ${p === page ? 'aria-current="page"' : ''}>${icon(i)}${t}</a>`).join('')}</nav><div class="tools">${button('help', icon('circle-help'), 'quiet sq', 'aria-label="How it works"')}${button('status', '<b class="dot"></b> ' + (online ? 'Web workspace' : 'Local workspace'), 'workspace', 'aria-label="Workspace settings"')}</div></div>`
}
const ready = (r) =>
  config.appId &&
  (!config.consumed || session?.proofs?.length) &&
  r.rules.every((x) => config.providers[x.source])
const pending = (source) => !config.providers?.[source]
const setupNote = (r) =>
  config.consumed
    ? 'The single live test has been reserved. Additional requests are disabled.'
    : r.rules.some((x) => x.source === 'okx' && pending('okx'))
      ? 'OKX receipt checks are available. Live issuance has not been enabled.'
      : online
        ? 'Live issuance is off for this request. You can check an existing file under Verify proof.'
        : 'Live issuance needs dedicated Primus settings for all selected sources.'
const active = (r) => !r.closed && Date.now() < r.expires
const mode = (r) =>
  r.rules.length === 1
    ? 'Meet this requirement'
    : r.required === r.rules.length
      ? 'Meet all ' + r.required + ' requirements'
      : 'Meet ' +
        (r.required === 1 ? 'any ' : 'at least ') +
        r.required +
        ' of ' +
        r.rules.length +
        ' requirements'
const requirement = (x) => `30-day spot volume ${x.op === '>' ? '&gt;' : '≥'} ${usd(x.value)}`
const rulePreview = (x, tail = '') =>
  `<div class="summary">${logo(x.source)}<div class="grow"><strong>${sources[x.source][0]}</strong><small>${requirement(x)}</small></div>${tail || icon('circle-dashed')}</div>`
function poster(r, view = false, tail = () => '', foot = '') {
  return `<section class="poster"><div class="art"><div class="grid"></div><img src="/link.png" alt="">${view ? '' : '<span class="previewLabel"><b></b> Live preview</span>'}<span class="dots">+</span></div>
 <div class="inside"><h2>${esc(r.name.trim() || 'Untitled request')}</h2><div class="sub">${mode(r)}</div>
 <div class="summaries">${r.rules.map((x, i) => rulePreview(x, tail(x, i))).join('')}</div>
 ${foot || button('preview', icon('eye') + 'Preview request', 'wide secondary')}
 <div class="expire">${icon('clock-3')} ${view && r.expires ? 'Expires ' + date(r.expires) : 'Expires in ' + windows[r.days]}</div></div></section>`
}
function condition(x, i) {
  return `<div class="condition">
 ${button('source-' + i, logo(x.source) + `<span class="left grow"><strong>${sources[x.source][0]}</strong><small>30-day spot volume${pending(x.source) ? ' · Preview' : ''}</small></span>` + icon('chevron-down'), 'picker', 'aria-label="Change ' + sources[x.source][0] + '"')}
 <div class="amount"><label class="operator"><select data-op="${i}" aria-label="Comparison for ${sources[x.source][0]}"><option value=">">Above</option><option value=">=" ${x.op === '>=' ? 'selected' : ''}>At least</option></select>${icon('chevron-down')}</label>
 <label class="money"><span>$</span><input data-value="${i}" aria-label="${sources[x.source][0]} volume in USD" inputmode="numeric" maxlength="11" value="${x.value ? Number(x.value).toLocaleString('en-US') : ''}" required><span>USD</span></label></div>
 ${button('remove-' + i, icon('trash-2'), 'quiet sq', 'aria-label="Remove ' + sources[x.source][0] + '" ' + (draft.rules.length === 1 ? 'disabled' : ''))}</div>`
}
function preview() {
  $('#preview').innerHTML =
    poster(draft) +
    `<div class="powered">${icon('fingerprint')} Proofs powered by <b>Primus zkTLS</b></div>`
  render()
}
function builder() {
  const n = draft.rules.length
  main.innerHTML = `<div class="intro spread"><div><h1>Create a proof request</h1><p>Ask for verified facts without collecting private account data.</p></div><div class="actions">${button('templates', icon('layout-grid') + 'Templates', 'secondary')}${button('create', 'Create link ' + icon('arrow-up-right'), 'primary')}</div></div>
 <div class="layout"><div class="stack">
 <section class="panel"><h2><span class="num">01</span> Request details</h2>
 <div class="fields"><label>Request title<input id="title" maxlength="60" autocomplete="off" placeholder="e.g. Trader access" value="${esc(draft.name)}"></label>
 <label>Expires after<span class="select">${icon('calendar-days')}<select id="expiry">${Object.entries(
   windows,
 )
   .map(([v, t]) => `<option value="${v}" ${draft.days == v ? 'selected' : ''}>${t}</option>`)
   .join('')}</select>${icon('chevron-down')}</span></label></div>
 </section>
 <section class="panel"><div class="spread"><h2><span class="num">02</span> Requirements</h2>
 <span class="select mode"><select aria-label="Required matches" id="required">${draft.rules.map((_, i) => `<option value="${i + 1}" ${draft.required === i + 1 ? 'selected' : ''}>${i + 1 === n ? 'Match all' : i === 0 ? 'Match any' : 'Match ' + (i + 1) + ' of ' + n}</option>`).join('')}</select>${icon('chevron-down')}</span></div>
 <div class="rules">${draft.rules.map((x, i) => (i ? `<div class="conj"><span>${draft.required === n ? 'AND' : draft.required === 1 ? 'OR' : '+'}</span></div>` : '') + condition(x, i)).join('')}</div>
 ${n < 4 ? button('add', icon('plus') + 'Add requirement', 'wide dashed') : ''}
 </section>
 <div class="privacy">${icon('lock-keyhole')}<div><strong>Private by default</strong><small>Share signed pass results without disclosing exact trading volumes.</small></div>${button('privacy', icon('info'), 'quiet sq', 'aria-label="Privacy details"')}</div>
 </div><aside id="preview"></aside></div>
 <div class="foot">ProofLink · Independent builder tool ${button('status', icon('sliders-horizontal') + (ready(draft) ? 'Issuer configured' : online ? 'Preview mode' : 'Issuer setup'), 'quiet')}</div>`
  preview()
}
const pathFor = (type, id) => location.origin + '/#' + type + '/' + id
function share(r, type = 'r') {
  const url = pathFor(type, r.id)
  modal(
    type === 'r' ? 'Request link created' : 'Share receipt',
    `<p>${esc(r.name)}</p><canvas id="qr"></canvas><div class="copyrow"><input id="url" readonly aria-label="Link" value="${esc(url)}">${button('copy', icon('copy') + 'Copy', 'secondary')}</div><p class="warning">${online ? 'Anyone with this link can view the ' + (type === 'r' ? 'request.' : 'signed receipt.') : 'Local link · Opens only on this computer while the server is running.'} ${type === 'r' && !ready(r) ? setupNote(r) : ''}</p>
 <div class="actions">${button('qr', icon('download') + 'QR', 'secondary')}<a class="btn primary grow" href="#${type}/${r.id}">Open ${type === 'r' ? 'request' : 'receipt'} ${icon('arrow-right')}</a></div>`,
  )
  QR.toCanvas($('#qr'), url, { width: 190, margin: 3, errorCorrectionLevel: 'M' }).catch(() =>
    toast('QR unavailable'),
  )
}
function save(filename, content) {
  const a = document.createElement('a')
  a.download = filename
  a.href = content
  a.click()
}
function jsonFile(name, data) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  )
  save(name, url)
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
function management() {
  main.innerHTML = `<div class="intro spread"><div><h1>My requests</h1><p>Links created in this browser on this workspace.</p></div><a class="btn primary" href="#build">${icon('plus')} New request</a></div>
 <div class="stack">${
   links.length
     ? links
         .map(
           (
             r,
             i,
           ) => `<section class="panel"><div class="spread"><div class="grow"><h2>${esc(r.name)}</h2><p>${r.closed ? 'Closed' : !active(r) ? 'Expired' : ready(r) ? 'Open' : 'Preview'} · ${r.responses.length} receipts · ${date(r.expires)}</p></div><div class="actions">
 ${button('clone-' + i, icon('copy'), 'sq secondary', 'aria-label="Duplicate request"')}
 ${active(r) ? button('close-' + i, icon('archive'), 'sq secondary', 'aria-label="Close request"') + button('share-' + i, icon('qr-code') + 'Share', 'secondary') : ''}
 <a href="#r/${r.id}" class="btn sq secondary" aria-label="View request">${icon('arrow-up-right')}</a></div></div>
 ${r.responses.map((x) => `<a class="summary" href="#receipt/${x.id}">Receipt · ${date(x.created)} ${icon('arrow-up-right')}</a>`).join('')}
 </section>`,
         )
         .join('')
     : '<section class="panel"><h2>No requests yet</h2><p>Build a link to start collecting proof receipts.</p></section>'
 }</div>`
  render()
}
function showRecipient(r) {
  const done = session?.proofs || [],
    closed = !active(r),
    enabled = ready(r) && !closed
  const buttonFor = (x) =>
    done.some((y) => x.source === y.source)
      ? icon('circle-check')
      : enabled && done.length < r.required
        ? button('prove-' + x.source, 'Prove', 'secondary mini', busy ? 'disabled' : '')
        : ''
  main.innerHTML = `<div class="single">${poster(r, true, buttonFor, closed ? '<p>This request has closed.</p>' : !enabled ? '<p class="warning">Preview only · ' + setupNote(r) + '</p>' : `<p>${done.length} of ${r.required} required checks complete. Proofs must be submitted within five minutes.</p>${done.length === r.required ? button('send', 'Share proof receipt', 'primary wide', busy ? 'disabled' : '') : '<p>Prove one condition at a time with the Primus extension. You review results before sharing.</p>'}`)}
 <p class="center">${button('privacy', icon('lock-keyhole') + 'What gets shared?', 'quiet')}</p></div>`
  render()
}
const deadline = (promise, ms) => {
  let timer
  return Promise.race([
    promise,
    new Promise((_, rej) => {
      timer = setTimeout(() => rej(Error('Timed out')), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}
async function prove(source) {
  const v = version,
    r = current
  if (
    !r ||
    !ready(r) ||
    !active(r) ||
    busy ||
    session?.proofs.some((p) => p.source === source) ||
    session?.proofs.length >= r.required
  )
    return
  busy = true
  showRecipient(r)
  modal(
    'Checking ' + sources[source][0],
    '<div class="spinner"></div><p>Follow the prompts in the Primus extension. Closing this window stops ProofLink from using the result.</p>',
  )
  const valid = () => version === v && dialog.open && dialog.querySelector('.spinner')
  try {
    const { PrimusZKTLS } = await import('@primuslabs/zktls-js-sdk')
    if (!valid()) return
    if (!window.primus) throw Error()
    if (!liveSDK) {
      const sdk = new PrimusZKTLS()
      await deadline(sdk.init(config.appId, undefined, { env: 'production' }), 10000)
      liveSDK = sdk
    }
    if (!valid()) return
    if (!session || session.expires <= Date.now()) {
      const s = await api('link/' + r.id + '/session', {})
      if (!valid()) return
      session = { ...s, proofs: [] }
    }
    const s = session
    const { signed } = await api('link/' + r.id + '/sign', { nonce: s.nonce, source })
    if (!valid()) return
    if (config.hosted) config.consumed = true
    const raw = await deadline(liveSDK.startAttestation(signed), 135000)
    if (!valid()) return
    const proof = await inspect(raw, r, s, source, config.providers[source])
    check(signature(proof, liveSDK))
    if (!valid()) return
    s.proofs.push({ source, proof })
    dialog.close()
  } catch {
    if (valid())
      modal(
        'No proof added',
        '<p>Check the Primus extension, account eligibility and issuer configuration. Unexpected or unverified results are discarded. ProofLink will not retry.</p>' +
          button('dismiss', 'Close', 'secondary'),
      )
  } finally {
    if (version === v) {
      busy = false
      showRecipient(r)
    }
  }
}

async function receipt(id) {
  const v = version,
    bundle = await api('receipt/' + id)
  const { request: r, proofs, time } = bundle
  const { PrimusZKTLS } = await import('@primuslabs/zktls-js-sdk')
  const sdk = new PrimusZKTLS()
  await verifyReceipt(bundle, sdk)
  if (v !== version) return
  current = { id, name: r.name, bundle }
  main.innerHTML = `<div class="single panel"><div class="passed">${icon('shield-check')} Verified at submission</div><h1>${esc(r.name)}</h1><p>${date(time)} · ${active(r) ? 'Request open' : 'Request closed or expired'}</p>
 ${proofs
   .map(({ source }) =>
     rulePreview(
       r.rules.find((x) => x.source === source),
       icon('check'),
     ),
   )
   .join('')}
 <p>Each signature and condition was checked against its assigned source. This receipt does not establish identity or current eligibility.</p>
 <div class="actions">${button('download', icon('download') + 'Export', 'secondary') + button('shareReceipt', 'Share receipt', 'primary')}</div></div>`
  render()
}
function verifier() {
  main.innerHTML = `<div class="single panel"><h1>Verify a proof</h1><p>Check a Primus zkTLS signature on this device. The file stays in your browser.</p>
 <label class="drop">${icon('file-up')}<strong>Choose a JSON file</strong><small>Primus attestation or ProofLink export · Up to 256 KB</small><input type="file" id="proof" accept=".json,application/json"></label>
 <div aria-live="polite" id="result"></div><p>A single attestation checks the signature only. ProofLink exports also check the original conditions. Neither establishes account ownership or current eligibility.</p></div>`
  render()
}
async function verifyFile(file) {
  const output = $('#result'),
    scan = ++fileVersion
  output.textContent = 'Checking signature…'
  try {
    check(file.size <= 262144)
    const data = JSON.parse(await file.text())
    const { PrimusZKTLS } = await import('@primuslabs/zktls-js-sdk')
    const sdk = new PrimusZKTLS()
    const isBundle = Object.hasOwn(data, 'proofs')
    if (isBundle) await verifyReceipt(data, sdk)
    else check(signature(data, sdk))
    if (scan !== fileVersion) return
    const label = isBundle ? 'Signatures and request conditions match' : 'Valid Primus signature'
    output.innerHTML = '<div class="passed">' + icon('shield-check') + label + '</div>'
    if (isBundle) {
      const request = normalize(data.request)
      output.innerHTML +=
        '<p>' +
        esc(request.name) +
        ' · ' +
        mode(request) +
        '</p>' +
        data.proofs
          .map(({ source }) =>
            rulePreview(
              request.rules.find((rule) => rule.source === source),
              icon('check'),
            ),
          )
          .join('') +
        '<p>Checked against the time recorded in the file. Submission and current status are unconfirmed.</p>'
    }
    render()
  } catch {
    if (scan === fileVersion)
      output.textContent = 'Cannot verify. Check the file format and Primus signature.'
  }
}
function pick(i) {
  const options = Object.keys(sources).filter((k) => !draft.rules.some((x) => x.source === k))
  if (!options.length) {
    toast('Remove one requirement before changing exchanges.')
    return
  }
  modal(
    i === draft.rules.length ? 'Add requirement' : 'Change source',
    '<p>Select an exchange for a 30-day spot trading volume check in USD.</p>' +
      options
        .map((k) =>
          button(
            'choose-' + i + '-' + k,
            logo(k) +
              '<span class="grow">' +
              sources[k][0] +
              (pending(k) ? ' · Preview only' : '') +
              '</span>' +
              icon('chevron-right'),
            'option',
          ),
        )
        .join('') || '',
  )
}
const details = `<p>ProofLink asks Primus for a yes/no comparison. The SDK runs through your browser extension. If the result includes a raw amount, ProofLink rejects it locally.</p><p>Sharing saves the passing signed statements, source, threshold, timestamps and request reference in this workspace. Anyone with the receipt link can read those details. Avoid personal information in titles.</p><p>Separate checks can concern different accounts. This tool does not prove that they belong to the same person.</p>`
async function act(action, el) {
  const [a, i, k] = action.split('-')
  switch (a) {
    case 'help':
      modal(
        'How it works',
        '<p>1. Pick a template or edit the trading thresholds. Choose how many checks must pass.</p><p>2. Create a link and preview it. Each request has a fixed expiry and can be closed in My requests.</p><p>3. A configured issuer can collect signed, passing conditions. The recipient chooses when to submit. Open a receipt to recheck its signatures.</p>' +
          button('status', 'Workspace setup', 'secondary'),
      )
      break
    case 'status':
      modal(
        online ? 'Web workspace' : 'Local workspace',
        `<p>${online ? 'Requests are stored privately. Anyone with a link can read its contents.' : 'Requests stay on this computer.'} Only the browser that created a request can manage it.</p><p>${
          config.consumed
            ? 'The single live test has been reserved. No additional attempts are available.'
            : config.appId
              ? 'Issuer configured for ' +
                Object.keys(config.providers)
                  .map((s) => sources[s][0])
                  .join(', ') +
                '.'
              : 'Live issuance is off. The host needs ProofLink credentials, reviewed templates and a signing budget. You can still build links and check existing signatures.'
        }</p><a class="btn secondary" target="_blank" rel="noopener noreferrer" href="https://dev.primuslabs.xyz/">Open Primus Dev Hub ${icon('external-link')}</a>`,
      )
      break
    case 'privacy':
      modal('What gets shared?', details)
      break
    case 'dismiss':
      dialog.close()
      break
    case 'templates':
      modal(
        'Request templates',
        '<p>Choose a starting point or import a saved request. This replaces your current draft.</p>' +
          templates
            .map(([title, info], j) =>
              button(
                'preset-' + j,
                icon('layers') +
                  `<span class="grow">${title}<small>${info}</small></span>` +
                  icon('chevron-right'),
                'option',
              ),
            )
            .join('') +
          '<div class="templateFiles">' +
          button('exportTemplate', icon('download') + 'Save draft', 'secondary') +
          '<label class="btn secondary">' +
          icon('file-up') +
          'Import draft<input id="draft-file" type="file" accept=".json,application/json"></label></div><p id="import-status" role="status">Drafts include only your title, conditions and expiry setting.</p>',
      )
      break
    case 'exportTemplate':
      jsonFile('prooflink-draft.json', { format: 'prooflink-draft-v1', draft: normalize(draft) })
      break
    case 'preset':
      draft = preset(+i)
      dialog.close()
      builder()
      break
    case 'source':
      pick(+i)
      break
    case 'add':
      pick(draft.rules.length)
      break
    case 'choose': {
      const all = draft.required === draft.rules.length && draft.rules.length > 1
      draft.rules[i] = { op: '>', value: 1000, ...draft.rules[i], source: k }
      if (all) draft.required = draft.rules.length
      dialog.close()
      builder()
      break
    }
    case 'remove':
      draft.rules.splice(+i, 1)
      draft.required = Math.min(draft.required, draft.rules.length)
      builder()
      break
    case 'preview':
      modal(
        'Recipient preview',
        poster(
          normalize(draft),
          true,
          undefined,
          '<p class="center">Preview only · No proof will be requested</p>',
        ),
      )
      break
    case 'create': {
      const request = normalize(draft),
        v = version
      el.disabled = true
      try {
        const r = await api('links', request)
        if (v === version) {
          share(r)
          draft = request
          builder()
        }
      } finally {
        el.disabled = false
      }
      break
    }
    case 'share':
      share(links[i])
      break
    case 'shareReceipt':
      share(current, 'receipt')
      break
    case 'clone':
      draft = normalize(links[i])
      location.hash = 'build'
      break
    case 'close':
      modal(
        'Close request?',
        `<p>Stop new responses to “${esc(links[i].name)}”. This cannot be undone. Existing receipts remain available.</p>${button('confirm-' + i, 'Close request', 'primary')}`,
      )
      break
    case 'confirm':
      await api('link/' + links[i].id + '/close', {})
      dialog.close()
      await route()
      break
    case 'copy':
      try {
        await navigator.clipboard.writeText($('#url').value)
        el.textContent = 'Copied'
      } catch {
        $('#url').select()
        el.textContent = 'Press ⌘C'
      }
      break
    case 'qr':
      save('prooflink-qr.png', $('#qr').toDataURL())
      break
    case 'download':
      jsonFile('prooflink-receipt.json', current.bundle)
      break
    case 'prove':
      if (!busy)
        modal(
          'Prove with ' + sources[i][0],
          `<p>${requirement(current.rules.find((x) => x.source === i))}</p><p>Primus will check your signed-in account through its browser extension. This can use the issuer’s quota. Only a passing condition can be shared.</p>${button('start-' + i, 'Continue to Primus', 'primary')}`,
        )
      break
    case 'start':
      if (!busy) await prove(i)
      break
    case 'send': {
      const v = version
      el.disabled = true
      try {
        const r = await api('link/' + current.id + '/submit', {
          nonce: session.nonce,
          proofs: session.proofs,
        })
        if (v === version) location.hash = 'receipt/' + r.id
      } finally {
        el.disabled = false
      }
      break
    }
  }
}
async function route() {
  const v = ++version
  dialog.close()
  busy = false
  session = null
  current = null
  const [page, id] = (location.hash.slice(1) || 'build').split('/')
  header(page)
  render()
  main.innerHTML = '<div class="spinner"></div>'
  window.scrollTo(0, 0)
  try {
    const settings = await api('config')
    if (v !== version) return
    config = settings
    header(page)
    render()
    if (page === 'requests') {
      const data = await api('links')
      if (v === version) {
        links = data
        management()
      }
    } else if (page === 'verify') verifier()
    else if (page === 'r' || page === 'receipt') {
      check(/^[a-f0-9]{40}$/.test(id), 'Invalid link.')
      if (page === 'r') {
        const r = await api('link/' + id)
        if (v === version) {
          current = r
          showRecipient(r)
        }
      } else await receipt(id)
    } else {
      if (page === 'binance' && config.appId && !config.consumed)
        draft = {
          name: 'Binance spot volume',
          days: 14,
          required: 1,
          rules: [{ source: 'binance', value: 1, op: '>=' }],
        }
      builder()
    }
  } catch {
    if (v === version)
      main.innerHTML =
        '<section class="single panel"><h2>Unable to open or verify</h2><p>Check the link and workspace availability. No proof has been confirmed.</p><a class="btn secondary" href="#build">Back to builder</a></section>'
  }
}
document.addEventListener('click', (e) => {
  if (e.target.closest('dialog a')) dialog.close()
  const b = e.target.closest('button[data-act]')
  if (b)
    act(b.dataset.act, b).catch((err) => {
      if (dialog.open) dialog.close()
      toast(err.message || 'Unable to complete action.')
    })
})
main.addEventListener('input', (e) => {
  const t = e.target
  if (t.id === 'proof') {
    if (t.files.length) verifyFile(t.files[0])
    return
  }
  if (t.id === 'title') draft.name = t.value
  else if (t.id === 'expiry') draft.days = +t.value
  else if (t.id === 'required') {
    draft.required = +t.value
    builder()
    return
  } else if (t.hasAttribute('data-value')) {
    const n = t.value.replaceAll(',', '')
    draft.rules[t.dataset.value].value = /^[0-9]{1,9}$/.test(n) ? +n : 0
    t.setAttribute('aria-invalid', !draft.rules[t.dataset.value].value)
  } else if (t.hasAttribute('data-op')) draft.rules[t.dataset.op].op = t.value
  else return
  preview()
})
main.addEventListener('change', (e) => {
  if (e.target.hasAttribute('data-value')) {
    const value = draft.rules[e.target.dataset.value].value
    if (value) e.target.value = value.toLocaleString('en-US')
  }
})
dialog.addEventListener('change', async (e) => {
  const input = e.target
  if (input.id !== 'draft-file' || !input.files.length) return
  const file = input.files[0]
  const status = $('#import-status')
  try {
    check(file.size <= 8192)
    const parsed = JSON.parse(await file.text())
    check(parsed.format === 'prooflink-draft-v1')
    const spec = normalize(parsed.draft)
    if (!input.isConnected || !dialog.open || file !== input.files[0]) return
    draft = spec
    dialog.close()
    builder()
    toast('Draft imported. Review your conditions before creating a link.')
  } catch {
    status.textContent = 'Choose a valid ProofLink draft under 8 KB.'
  }
})
window.addEventListener('hashchange', route)
route()
