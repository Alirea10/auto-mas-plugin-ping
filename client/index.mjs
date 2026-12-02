const resultLabels = {
  reachable: '收到回包',
  unreachable: '未收到回包',
  timeout: '探测超时',
  'dns-error': '域名解析失败',
  error: '探测失败',
}

function node(tag, text) {
  const element = document.createElement(tag)
  if (text !== undefined) element.textContent = text
  return element
}

function field(list, label) {
  const row = node('div')
  const value = node('dd', '—')
  row.append(node('dt', label), value)
  list.append(row)
  return value
}

export async function mount(element, { query, act, signal }) {
  const style = node('link')
  style.rel = 'stylesheet'
  style.href = new URL('./style.css', import.meta.url).href
  const panel = node('section')
  panel.className = 'masc-ping'
  panel.setAttribute('aria-label', '网络连通性探测')
  const details = node('dl')
  const target = field(details, '探测目标')
  const mode = field(details, '自动巡检')
  const status = field(details, '运行状态')
  status.setAttribute('role', 'status')
  const result = field(details, '最近结果')
  const address = field(details, '探测地址')
  const duration = field(details, '总耗时')
  const time = field(details, '探测时间')

  const controls = node('div')
  controls.className = 'masc-ping-controls'
  const run = node('button', '立即 Ping')
  run.type = 'button'
  const refresh = node('button', '刷新状态')
  refresh.type = 'button'
  controls.append(run, refresh)
  const note = node('p')
  note.className = 'masc-ping-note'
  const error = node('p')
  error.setAttribute('role', 'alert')
  panel.append(details, controls, note, error)
  element.replaceChildren(style, panel)

  let sequence = 0
  let pending = false
  let disposed = false
  const isCurrent = request => request === sequence && !disposed && !signal.aborted

  function render(snapshot) {
    const last = snapshot.lastResult
    target.textContent = snapshot.target
    mode.textContent = snapshot.intervalSeconds ? `每 ${snapshot.intervalSeconds} 秒` : '关闭'
    status.textContent = snapshot.running ? '探测中…' : '空闲'
    const label = last ? resultLabels[last.status] ?? '未知结果' : '尚未探测'
    result.textContent = label
    result.dataset.status = last?.status ?? ''
    address.textContent = last?.address ?? '—'
    duration.textContent = last ? `${last.durationMs} ms` : '—'
    time.textContent = last ? new Date(last.checkedAt).toLocaleString() : '—'
    note.textContent = last?.message && last.message !== label ? last.message : ''
    error.textContent = ''
  }

  async function update() {
    if (pending || disposed || signal.aborted) return
    const request = ++sequence
    try {
      const snapshot = await query('ping.status')
      if (isCurrent(request)) render(snapshot)
    } catch (cause) {
      if (isCurrent(request)) error.textContent = cause instanceof Error ? cause.message : '无法刷新探测状态'
    }
  }

  async function runPing() {
    if (pending || disposed || signal.aborted) return
    const request = ++sequence
    const previous = status.textContent
    pending = run.disabled = refresh.disabled = true
    status.textContent = '探测中…'
    error.textContent = ''
    try {
      const snapshot = await act('ping.run')
      if (isCurrent(request)) render(snapshot)
    } catch (cause) {
      if (isCurrent(request)) {
        status.textContent = previous
        error.textContent = cause instanceof Error ? cause.message : '无法执行探测'
      }
    } finally {
      pending = false
      if (isCurrent(request)) run.disabled = refresh.disabled = false
    }
  }

  refresh.addEventListener('click', update, { signal })
  run.addEventListener('click', runPing, { signal })

  await update()
  return {
    update,
    dispose() {
      disposed = true
      element.replaceChildren()
    },
  }
}
