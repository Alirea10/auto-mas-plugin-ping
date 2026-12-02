import { execFile } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import { addAbortListener } from 'node:events'
import { isIP } from 'node:net'
import { win32 } from 'node:path'
import { domainToASCII } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const messages = {
  reachable: '已收到目标的 ICMP 回应',
  unreachable: '系统报告目标不可达',
  timeout: '在时限内未收到 ICMP 回应',
  'dns-error': '无法解析目标域名',
  error: '无法执行系统 Ping，请在系统日志或终端检查网络工具',
}

export function normalizeTarget(value) {
  const target = value.trim()
  if (isIP(target)) return target
  const validDomainCharacters = /^[\p{L}\p{M}\p{N}.-]+$/u
  const ascii = target.length <= 254 && validDomainCharacters.test(target) ? domainToASCII(target) : ''
  const domain = ascii.replace(/\.$/u, '')
  const dnsLabel = /^[\da-z](?:[\da-z-]{0,61}[\da-z])?$/iu
  if (!domain || isIP(domain) || domain.length > 253 || !domain.split('.').every(label => dnsLabel.test(label))) {
    throw new Error('检测目标必须是有效的域名、IPv4 或 IPv6 地址')
  }
  return ascii
}

export function pingCommand(platform, address, remainingMs) {
  const family = isIP(address)
  if (!family) throw new Error('Ping 命令需要数字 IP 地址')
  if (platform === 'win32') {
    return {
      file: win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'PING.EXE'),
      args: ['-' + family, '-n', '1', '-w', String(remainingMs), address],
    }
  }
  if (platform === 'darwin') {
    return { file: family === 6 ? '/sbin/ping6' : '/sbin/ping', args: ['-n', '-c', '1', address] }
  }
  if (platform === 'linux') {
    return { file: 'ping', args: ['-' + family, '-n', '-c', '1', '-W', String(Math.ceil(remainingMs / 1000)), address] }
  }
  throw new Error('当前系统不支持 Ping 检测')
}

async function executePing(file, args, signal, platform) {
  const env = platform === 'win32' ? process.env : { ...process.env, LC_ALL: 'C' }
  try {
    const result = await exec(file, args, { shell: false, windowsHide: true, signal, env, encoding: 'latin1', maxBuffer: 16 * 1024 })
    return { code: 0, ...result }
  } catch (error) {
    if (typeof error.code !== 'number') throw error
    return { code: error.code, stdout: error.stdout, stderr: error.stderr }
  }
}

function comparableAddress(address) {
  if (isIP(address) !== 6) return address
  return new URL('http://[' + address.split('%')[0] + ']').hostname
}

export function classifyPing(platform, { code, stdout, stderr }, address) {
  if (platform === 'win32') {
    // Windows can exit zero when a router returns an unreachable packet. Look
    // for a timed reply from the requested address, independent of display language.
    const expected = comparableAddress(address)
    const replies = /(?:^|[ \t])([a-f\d:.]+(?:%[\w.-]+)?)(?:[ \t]+[^:\r\n]*)?:[ \t]+(\S.*)$/iu
    let networkReply = false
    for (const line of stdout.split(/\r?\n/u)) {
      const reply = replies.exec(line)
      if (!reply || !isIP(reply[1])) continue
      const hasTiming = /[=<][ \t]*\d+[ \t]*(?:ms\b|[\x80-\xff]+(?=[ \t]|$))/iu.test(reply[2])
      if (comparableAddress(reply[1]) === expected && hasTiming) return 'reachable'
      networkReply = true
    }
    if (networkReply) return 'unreachable'
    if (stderr.trim() || /^PING:/imu.test(stdout)) return 'error'
    return code === 1 ? 'timeout' : 'error'
  }

  if (code === 0) return 'reachable'
  if (/\bunreachable\b|\bno route to host\b/iu.test(stdout + '\n' + stderr)) return 'unreachable'
  if ((platform === 'linux' && code === 1) || (platform === 'darwin' && code === 2)) return 'timeout'
  return 'error'
}

function waitForLookup(pending, signal) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const onAbort = addAbortListener(signal, () => reject(signal.reason))
    pending.then(resolve, reject).finally(() => onAbort[Symbol.dispose]())
  })
}

export function createPingService({ target, timeoutMs, intervalSeconds }, {
  platform = process.platform, lookup: lookupHost = lookup, execute = executePing,
} = {}) {
  const lifetime = new AbortController()
  let pendingLookup
  let running
  let lastResult = null

  const snapshot = () => ({ target, timeoutMs, intervalSeconds, running: !!running, lastResult })

  function addressForTarget(signal) {
    if (isIP(target)) return target
    // Native getaddrinfo cannot be cancelled. Reuse it if the previous deadline
    // elapsed before it settled, so retries cannot queue more lookups.
    pendingLookup ??= Promise.resolve().then(() => lookupHost(target)).finally(() => { pendingLookup = undefined })
    return waitForLookup(pendingLookup, signal).then(result => result.address)
  }

  async function probe() {
    const started = performance.now()
    const deadline = new AbortController()
    const signal = AbortSignal.any([lifetime.signal, deadline.signal])
    const timer = setTimeout(() => deadline.abort(), timeoutMs)
    let address = null
    let status
    let failureMessage
    try {
      const resolved = await addressForTarget(signal)
      if (!isIP(resolved)) throw new Error('未解析到数字 IP 地址')
      address = resolved
      signal.throwIfAborted()
      const remainingMs = Math.floor(timeoutMs - (performance.now() - started))
      if (remainingMs <= 0) deadline.abort()
      signal.throwIfAborted()
      const { file, args } = pingCommand(platform, address, remainingMs)
      const result = await execute(file, args, signal, platform)
      lifetime.signal.throwIfAborted()
      status = deadline.signal.aborted || performance.now() - started >= timeoutMs
        ? 'timeout' : classifyPing(platform, result, address)
    } catch (error) {
      lifetime.signal.throwIfAborted()
      status = deadline.signal.aborted || performance.now() - started >= timeoutMs
        ? 'timeout' : address ? 'error' : 'dns-error'
      if (status === 'error' && error.code === 'ENOENT') failureMessage = '系统未安装 Ping 命令'
      if (status === 'error' && error.code === 'EACCES') failureMessage = '系统未授予执行 Ping 命令的权限'
    } finally {
      clearTimeout(timer)
    }
    return {
      status, address, durationMs: Math.round(performance.now() - started), checkedAt: new Date().toISOString(),
      message: failureMessage ?? messages[status],
    }
  }

  return {
    get active() { return !lifetime.signal.aborted },
    snapshot,
    run() {
      if (lifetime.signal.aborted) return Promise.reject(lifetime.signal.reason)
      running ??= probe().then(result => {
        running = undefined
        lifetime.signal.throwIfAborted()
        lastResult = result
        return snapshot()
      }, error => {
        running = undefined
        throw error
      })
      return running
    },
    close() { lifetime.abort(new Error('Ping 插件已停用')) },
  }
}
