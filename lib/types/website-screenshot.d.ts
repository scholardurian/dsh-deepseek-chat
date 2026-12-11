/**
 * 官网侧的截图入口。
 *
 * CHAT 的输入框在独立 document（chat.deepseek.com）里，宿主的槽位挂不进去，所以沿用
 * 插件已有的「注入脚本 + console 通道」桥：
 *   注入按钮 ──点击──▶ console.log('dsh-chat-shot:capture')
 *        ──▶ 宿主（web-surface）收到标记，调自己的截图路由
 *        ──▶ 拿到 PNG 后用 executeScript 注入一段投递脚本
 *        ──▶ 官网输入框收到一次真实 paste/drop，图片进入官网附件链路
 *
 * 这条通道只传一个固定标记和一张自己截的图，不读网页数据、不碰登录信息。
 */
export declare const WEBSITE_SCREENSHOT_MARKER = "dsh-chat-shot:";
export type WebsiteScreenshotAction = 'capture';
/** 序列化进官网页面：在「深度思考」左侧插一个「+」按钮，点开后弹出截图菜单项。 */
export declare function websiteScreenshotScript(): string;
/** 只认这一个固定标记，其余 console 输出一律忽略。 */
export declare function parseWebsiteScreenshotMessage(value: unknown): WebsiteScreenshotAction | null;
/** 把截图投递进官网输入框：先用 paste（多数聊天页据此收剪贴板文件），再用 drop 兜底。 */
export declare function websiteScreenshotDeliveryScript(dataUrl: string, name: string): string;
