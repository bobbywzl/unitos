import type { en } from "@/lib/i18n/dict/signin";

export const zh: Record<keyof typeof en, string> = {
  heroA: "你的第二大脑",
  heroB: "Unitos",
  topLine: "化繁为简，一览全部。",
  // The first screen of the card: one flow for sign in and sign up.
  firstTitle: "登录或注册",
  start: "开始",
  continue: "继续",
  ctaTitle: "第一次来？创建你的第一个项目",
  signinTitle: "欢迎回来",
  forgotTitle: "重置密码",
  startNow: "立即开始——免费",
  signIn: "登录",
  emailLabel: "邮箱",
  passwordLabel: "密码",
  confirmPasswordLabel: "确认密码",
  forgot: "忘记密码？",
  sendReset: "发送重置链接",
  or: "或",
  google: "使用 Google 继续",
  apple: "使用 Apple 继续",
  noCard: "无需银行卡。免费试用全部功能两个月。",

  // The beta notice: opens once per tab when the page loads.
  betaTitle: "Unitos 正处于测试阶段",
  betaBow: "谢谢你！",
  betaThanks: "感谢你这么早就来到这里。你的项目和反馈塑造着 Unitos。",
  betaFree: "作为感谢，每个测试账户都可以免费使用 Unitos，token 用量不设上限。",
  betaSigned: "——Unitos 团队",
  betaContinue: "继续",

  // Check-your-email state (/signin?sent=<email>; mode=forgot after a reset)
  sentTitle: "请查收邮件",
  sentTo: "确认链接已发送至",
  sentRest: "点击链接即可进入账户。链接 30 分钟内有效。",
  resetSentTo: "如果已有账户，重置链接将发往",
  resetSentRest: "点击链接设置新密码。链接 30 分钟内有效。",
  sentBack: "换一个邮箱",

  // The confirmation email
  emailSubject: "确认你的邮箱——Unitos",
  emailTitle: "确认你的邮箱",
  emailBody: "点击按钮确认这个邮箱地址，创建你的 Unitos 账户。",
  emailCta: "确认邮箱",
  emailExpiry: "链接 30 分钟内有效。",
  emailIgnore: "如果这不是你发起的请求，忽略这封邮件即可。",

  // The reset email
  resetEmailSubject: "重置密码——Unitos",
  resetEmailTitle: "重置密码",
  resetEmailBody: "点击按钮为你的 Unitos 账户设置新密码。",
  resetEmailCta: "设置新密码",

  // The reset page (/reset)
  setPassword: "设置密码",
  resetTitle: "设置新密码",

  deckTabs: "导入|阅读器|批注|笔记|整页笔记|整页批注|图谱|协作",
  deckCaptions: "拖入 PDF 或粘贴链接。Unitos 把它变成可以处理的文档。|选中一段。高亮、简化、评论、解释、提问或可视化。|缩小页面。文档的每条批注都带着自己的类别色。|把一段原文加进笔记。在文章旁边写。|并排对比笔记。把两条合并成一条。|项目的每条批注都在一页上。打开一条，或搜索全部。|每份文档、每条链接都画出来。助手跨文档回答。|共享项目。一起阅读、评论、回复。",
  deckPrev: "上一屏",
  deckNext: "下一屏",

  tagline: "一个项目 · 每条笔记有锚点 · 由你接受",

  // Single-reader mode
  singleTitle: "此实例未开启登录。",
  singleDesc:
    "当前以单人阅读器模式运行。设置 SESSION_SECRET，并配置 Google（GOOGLE_CLIENT_ID、GOOGLE_CLIENT_SECRET）、Apple（APPLE_CLIENT_ID、APPLE_TEAM_ID、APPLE_KEY_ID、APPLE_PRIVATE_KEY）或邮箱（RESEND_API_KEY、EMAIL_FROM）凭据即可开启登录。",
  singleContinue: "打开 Unitos",

  // Callback errors
  errNoCode: "Google 未返回授权码",
  errState: "登录状态不匹配——请重试",
  errVerify: "无法验证你的 Google 身份",
  errAppleNoCode: "Apple 未返回授权码",
  errAppleVerify: "无法验证你的 Apple 身份",
  errEmailInvalid: "请输入有效的邮箱",
  errEmailSend: "确认邮件发送失败——请重试",
  errEmailToken: "确认链接已过期或已使用——请重新申请",
  errBadLogin: "邮箱或密码不正确",
  errNoPassword: "该账户还没有密码——请用“忘记密码”设置一个",
  errBlocked: "该邮箱已被封禁",
  errExpired: "登录已过期或已使用——请重试",
  errPasswordShort: "密码至少 8 个字符",
  errPasswordMatch: "两次输入的密码不一致",
  inviteLine: "{name} 邀请你加入 {project}",
  inviteCta: "打开项目",
  inviteFor: "此邀请发给 {email}",
  inviteSignedInAs: "你当前登录的是 {email}",
  inviteSwitch: "切换账户",
};
