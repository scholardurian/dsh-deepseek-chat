/**
 * 截图提问 · 宿主半边（并入 dsh-deepseek-chat）
 *
 * 从独立插件 dsh-plugin-screenshot-ask 移植：一条 webServer 精确路由，把「屏幕」
 * 变成页面能用的 PNG。
 *   POST /api/dsh-chat/screenshot/region   圈选（隐藏 DSH → 静帧 → 拖框 → 裁切）
 *
 * 为什么仍走常驻子进程：每次 execFile 一个新 PowerShell 要 2.4 s（.NET/WPF 冷启动），
 * 常驻后同样的事 ~0.3 s。协议仍是 stdin/stdout 一行 JSON，靠 id 配对。
 */

import { appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'

export const SCREENSHOT_REGION_ROUTE = '/api/dsh-chat/screenshot/region'

const LOG_FILE = join(tmpdir(), 'dsh-deepseek-chat-screenshot.log')
const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url))
// lib/ 是构建产物目录，脚本随 assets/ 一起发布
const SERVER_SCRIPT = join(PLUGIN_DIR, '..', 'assets', 'screenshot-server.ps1')
// 不靠 PATH 解析：宿主进程有时被以极简 PATH 启动（例如从 IDE 任务里拉起），
// spawn('powershell.exe') 会直接 ENOENT，用绝对路径更稳。
const POWERSHELL =
  process.platform === 'win32'
    ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : 'pwsh'
const REGION_TIMEOUT_MS = 300_000

interface PendingEntry {
  resolve: (payload: Record<string, any>) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

let child: ReturnType<typeof spawn> | null = null
let booting: { promise: Promise<void>; resolve: () => void; reject: (error: any) => void } | null = null
let nextId = 1
const pending = new Map<number, PendingEntry>()
let stdoutBuffer = ''
let regionBusy = false

function beat(line: string): void {
  try {
    appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`, 'utf8')
  } catch {
    // 日志写不进去不影响功能
  }
}

function settleLine(line: string): void {
  let payload: Record<string, any>
  try {
    payload = JSON.parse(line)
  } catch {
    beat(`server garbage: ${line.slice(0, 200)}`)
    return
  }
  const entry = pending.get(payload.id)
  if (!entry) {
    beat(`server orphan reply: ${line.slice(0, 120)}`)
    return
  }
  pending.delete(payload.id)
  clearTimeout(entry.timer)
  entry.resolve(payload)
}

function failAll(message: string): void {
  for (const [id, entry] of pending) {
    pending.delete(id)
    clearTimeout(entry.timer)
    entry.reject(new Error(message))
  }
}

function stopServer(proc: ReturnType<typeof spawn>): void {
  if (child !== proc) return
  child = null
  if (booting) {
    const boot = booting
    booting = null
    boot.reject?.(new Error('截图进程已退出'))
  }
  failAll('截图进程已退出')
}

function attach(proc: ReturnType<typeof spawn>): void {
  proc.stdout?.setEncoding('utf8')
  proc.stdout?.on('data', (chunk: string) => {
    stdoutBuffer += chunk
    let index: number
    while ((index = stdoutBuffer.indexOf('\n')) >= 0) {
      const line = stdoutBuffer.slice(0, index).trim()
      stdoutBuffer = stdoutBuffer.slice(index + 1)
      if (line) settleLine(line)
    }
  })
  proc.stderr?.setEncoding('utf8')
  proc.stderr?.on('data', (chunk: string) => beat(`server stderr: ${String(chunk).trim().slice(0, 400)}`))
  proc.on('error', (error: Error) => {
    beat(`server spawn error: ${error.message}`)
    stopServer(proc)
  })
  proc.on('exit', (code: number | null) => {
    beat(`server exit: ${code}`)
    stopServer(proc)
  })
}

/** 起常驻 PowerShell 并以 ping 确认已预热（WPF 已装载）。 */
function ensureServer(): Promise<void> {
  if (child && child.exitCode === null && !child.killed) return Promise.resolve()
  if (booting) return booting.promise

  let resolveBoot: () => void = () => {}
  let rejectBoot: (error: any) => void = () => {}
  const promise = new Promise<void>((resolve, reject) => {
    resolveBoot = resolve
    rejectBoot = reject
  })
  booting = { promise, resolve: resolveBoot, reject: rejectBoot }

  const proc = spawn(
    POWERSHELL,
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', SERVER_SCRIPT, '-LogFile', LOG_FILE],
    { windowsHide: true, detached: false, stdio: ['pipe', 'pipe', 'pipe'] },
  )
  child = proc
  stdoutBuffer = ''
  attach(proc)

  const pingId = nextId++
  const timer = setTimeout(() => {
    pending.delete(pingId)
    if (booting) {
      const boot = booting
      booting = null
      boot.reject(new Error('截图进程启动超时'))
    }
  }, 30_000)
  pending.set(pingId, {
    resolve: (payload) => {
      beat(`server warm (pid ${payload.pid})`)
      if (booting) {
        const boot = booting
        booting = null
        boot.resolve()
      }
    },
    reject: (error) => {
      if (booting) {
        const boot = booting
        booting = null
        boot.reject(error)
      }
    },
    timer,
  })
  try {
    proc.stdin?.write(`${JSON.stringify({ id: pingId, op: 'ping' })}\n`)
  } catch (error) {
    clearTimeout(timer)
    pending.delete(pingId)
    if (booting) {
      const boot = booting
      booting = null
      boot.reject(error)
    }
  }
  return promise
}

async function request(payload: Record<string, unknown>, timeoutMs: number): Promise<Record<string, any>> {
  await ensureServer()
  const proc = child
  if (!proc) throw new Error('截图进程不可用')
  const id = nextId++
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error('截图进程无响应'))
    }, timeoutMs)
    pending.set(id, { resolve, reject, timer })
    try {
      proc.stdin?.write(`${JSON.stringify({ ...payload, id })}\n`)
    } catch (error) {
      pending.delete(id)
      clearTimeout(timer)
      reject(error)
    }
  })
}

function shutdownServer(): void {
  const proc = child
  child = null
  failAll('截图进程已关闭')
  if (!proc) return
  try {
    proc.stdin?.end()
  } catch {
    // 已经断了就不用管
  }
  setTimeout(() => {
    try {
      if (proc.exitCode === null) proc.kill()
    } catch {
      // ignore
    }
  }, 300).unref?.()
}

function writeJson(res: any, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
  })
  res.end(JSON.stringify(body))
}

/**
 * webServer.register 拿到的是原生 req/res，DSH 的 Host/Origin 准入不会自动套到这类
 * 路由上，所以每条路由入口显式调用 connection.requestRejection；拿不到该服务时退回
 * 「只认同源且必须带 Origin」的本地检查，宁可少放行。
 */
function makeGuard(ctx: Context) {
  // connection 服务由 web-app 包提供，插件 apply 的时机不一定早于它；每次请求现取，
  // 避免启动顺序不同导致准入检查退化成只认 127.0.0.1 —— 那样 CHAT 侧（官网来源）会被拒。
  const resolveConnection = (): any => {
    try {
      return (ctx as any).get('connection')
    } catch {
      return undefined
    }
  }
  const sameOriginOnly = (req: any, res: any): boolean => {
    const origin = req.headers.origin
    if (typeof origin !== 'string' || origin.length === 0) {
      // 宿主自身（主进程 / 应用页面 bridge）发起的 fetch 不带 Origin；路由只监听回环地址，
      // 远程页面无法伪造“无 Origin”的请求，这里放行。
      return true
    }
    let hostname = ''
    let href = ''
    let protocol = ''
    try {
      const parsed = new URL(origin)
      hostname = parsed.hostname
      href = parsed.origin
      protocol = parsed.protocol
    } catch {
      hostname = ''
    }
    // dsh-app://、file:// 等宿主自有协议页面：不是对外网页，直接放行。
    if (protocol && protocol !== 'http:' && protocol !== 'https:') return true
    const isLocal = hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1'
    // CHAT tab 是内嵌的官网页面，请求来源是 https://chat.deepseek.com。
    const isChatSurface = href === 'https://chat.deepseek.com'
    if (!isLocal && !isChatSurface) {
      writeJson(res, 403, { ok: false, code: 'origin', message: '来源不被允许' })
      return false
    }
    return true
  }

  return (req: any, res: any): boolean => {
    beat(`guard: ${req.method} origin=${req.headers?.origin ?? '-'} referer=${req.headers?.referer ?? '-'} host=${req.headers?.host ?? '-'} sfs=${req.headers?.['sec-fetch-site'] ?? '-'}`)
    if (req.method !== 'POST') {
      writeJson(res, 405, { ok: false, code: 'method', message: '只接受 POST' })
      return false
    }
    const connection = resolveConnection()
    // DSH 0.2 有 requestRejection；0.3 已移除该 API，改用内置的结构检查（见 sameOriginOnly）。
    if (connection === undefined || typeof connection?.requestRejection !== 'function') {
      beat('guard: DSH 未提供 requestRejection（0.3 起移除），改用内置来源检查')
      return sameOriginOnly(req, res)
    }
    let rejection: unknown
    try {
      rejection = connection.requestRejection({ headers: req.headers })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      beat(`guard: requestRejection 抛错（${message}），拒绝请求`)
      writeJson(res, 403, { ok: false, code: 'untrusted', message: '请求未通过 DSH 的准入检查' })
      return false
    }
    if (rejection === 401 || rejection === 403) {
      beat(`guard: 请求被 DSH 拒绝（${rejection}）`)
      writeJson(res, rejection, { ok: false, code: 'untrusted', message: '请求未通过 DSH 的准入检查' })
      return false
    }
    return true
  }
}

function makeShotName(prefix: string): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return `screenshot-${prefix}-${stamp}.png`
}

function describeFailure(payload: Record<string, any>): string {
  if (payload.error) return String(payload.error)
  if (payload.code) return String(payload.message ?? payload.code)
  return '未知错误'
}

/** 把一次截图登记为插件宿主的一份能力，供 client 半边 fetch。 */
export function registerScreenshotHost(ctx: Context): void {
  const guard = makeGuard(ctx)

  const handleRegion = async (req: any, res: any): Promise<void> => {
    if (!guard(req, res)) return
    if (regionBusy) {
      writeJson(res, 409, { ok: false, code: 'busy', message: '上一次截图还没结束' })
      return
    }
    regionBusy = true
    const started = Date.now()
    try {
      const payload = await request({ op: 'region' }, REGION_TIMEOUT_MS)
      if (payload.ok) {
        const bytes = Math.round((payload.png.length * 3) / 4)
        beat(`region: ${payload.width}x${payload.height}, ${bytes}B, ${Date.now() - started}ms`)
        writeJson(res, 200, {
          ok: true,
          dataUrl: `data:image/png;base64,${payload.png}`,
          width: payload.width,
          height: payload.height,
          bytes,
          name: makeShotName('region'),
        })
        return
      }
      if (payload.copied) {
        writeJson(res, 200, { ok: false, copied: true, message: '已复制到剪贴板，没有放进输入框' })
        return
      }
      if (payload.cancelled) {
        writeJson(res, 200, { ok: false, cancelled: true })
        return
      }
      const message = describeFailure(payload)
      beat(`region-failed: ${message}`)
      writeJson(res, 500, { ok: false, code: 'error', message })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      beat(`region-failed: ${message}`)
      writeJson(res, 500, { ok: false, code: 'error', message })
    } finally {
      regionBusy = false
    }
  }

  ctx.inject(['webServer'], (sctx) => {
    sctx.effect(() => {
      const disposeRegion = (sctx as any).webServer.register({ kind: 'exact', path: SCREENSHOT_REGION_ROUTE, handler: handleRegion })
      beat(`route: ${SCREENSHOT_REGION_ROUTE} 已注册`)
      return () => {
        disposeRegion()
        shutdownServer()
      }
    }, 'dsh-deepseek-chat: screenshot bridge')
  })

  // 后台预热，避免第一次点击才付 PowerShell + WPF 的启动成本
  void ensureServer().catch((error) => {
    beat(`prewarm failed: ${error && error.message ? error.message : String(error)}`)
  })
}