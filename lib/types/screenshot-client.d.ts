/**
 * 截图提问 · 页面半边（并入 dsh-deepseek-chat）
 *
 * HARNESS 侧的入口是一个「命令」（commandUi），出现在输入框左下角「+」面板里，
 * 与原先 dsh-plugin-screenshot-ask 的调用方式一致；触发后截屏并把图片按「用户拖进来的
 * 文件」交给 DSH 原生附件链路（缩略图/上传/发送全走原生）。
 *
 * CHAT 侧的入口在官网页面里，由 website-screenshot.ts 注入，经 console 通道回到宿主。
 */
export declare const SCREENSHOT_REGION_ROUTE = "/api/dsh-chat/screenshot/region";
export interface ScreenshotResult {
    readonly ok: boolean;
    readonly dataUrl?: string;
    readonly width?: number;
    readonly height?: number;
    readonly bytes?: number;
    readonly name?: string;
    readonly copied?: boolean;
    readonly cancelled?: boolean;
    readonly message?: string;
}
/** 调宿主截图路由；失败抛 Error（message 直接给用户看）。 */
export declare function captureRegion(): Promise<ScreenshotResult>;
/**
 * 把图片作为「用户拖进来的文件」交给当前可见的输入框：ui-attachment 在 document 上监听
 * drop，只看 dataTransfer.types 是否含 Files，所以派发一次真实 DragEvent 就够。
 */
export declare function deliverImageToVisibleComposer(dataUrl: string, name: string): void;
