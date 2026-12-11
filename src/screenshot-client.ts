/**
 * 截图提问 · 页面半边（并入 dsh-deepseek-chat）
 *
 * HARNESS 侧的入口是一个「命令」（commandUi），出现在输入框左下角「+」面板里，
 * 与原先 dsh-plugin-screenshot-ask 的调用方式一致；触发后截屏并把图片按「用户拖进来的
 * 文件」交给 DSH 原生附件链路（缩略图/上传/发送全走原生）。
 *
 * CHAT 侧的入口在官网页面里，由 website-screenshot.ts 注入，经 console 通道回到宿主。
 */

export const SCREENSHOT_REGION_ROUTE = '/api/dsh-chat/screenshot/region'

export interface ScreenshotResult {
  readonly ok: boolean
  readonly dataUrl?: string
  readonly width?: number
  readonly height?: number
  readonly bytes?: number
  readonly name?: string
  readonly copied?: boolean
  readonly cancelled?: boolean
  readonly message?: string
}

/** 调宿主截图路由；失败抛 Error（message 直接给用户看）。 */
export async function captureRegion(): Promise<ScreenshotResult> {
  const response = await fetch(SCREENSHOT_REGION_ROUTE, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
    credentials: 'same-origin',
  })
  let payload: ScreenshotResult | null = null
  try {
    payload = await response.json()
  } catch {
    payload = null
  }
  if (!response.ok || !payload) {
    const message = (payload && (payload.message || 'HTTP ' + response.status)) || 'HTTP ' + response.status
    throw new Error(String(message))
  }
  return payload
}

function dataUrlToFile(dataUrl: string, name: string): File {
  const comma = dataUrl.indexOf(',')
  if (comma < 0) throw new Error('not a data URL')
  const mediaType = (dataUrl.slice(0, comma).match(/^data:([^;]+)/) || [, 'image/png'])[1] as string
  const binary = atob(dataUrl.slice(comma + 1))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return new File([bytes], name, { type: mediaType })
}

const EDITOR_SELECTOR = '[contenteditable="true"],[contenteditable="plaintext-only"],[role="textbox"],textarea'

/** 挑一个「当前真正可见」的输入框：CHAT 的官网 webview 与 HARNESS 的 composer 可能同时在 DOM 里。 */
function pickVisibleEditor(): Element | null {
  const candidates = Array.from(document.querySelectorAll(EDITOR_SELECTOR))
  let best: Element | null = null
  let bestArea = 0
  for (const element of candidates) {
    const rect = element.getBoundingClientRect()
    if (rect.width < 40 || rect.height < 12) continue
    const style = getComputedStyle(element)
    if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0') continue
    const area = rect.width * rect.height
    if (area > bestArea) {
      bestArea = area
      best = element
    }
  }
  return best
}

/**
 * 把图片作为「用户拖进来的文件」交给当前可见的输入框：ui-attachment 在 document 上监听
 * drop，只看 dataTransfer.types 是否含 Files，所以派发一次真实 DragEvent 就够。
 */
export function deliverImageToVisibleComposer(dataUrl: string, name: string): void {
  const file = dataUrlToFile(dataUrl, name)
  const dataTransfer = new DataTransfer()
  dataTransfer.items.add(file)

  const target = pickVisibleEditor() ?? document.body
  for (const type of ['dragenter', 'drop']) {
    target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }))
  }
  if (target instanceof HTMLElement) {
    try {
      target.focus()
    } catch {
      // 焦点是尽力而为
    }
  }
}