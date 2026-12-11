// Mock 模式：没有配置 Kling 密钥时使用。
// 模拟一次生成约 25 秒：每 2 秒推进进度，完成后返回本地演示视频 /demo.mp4。
// /demo.mp4 是 MDN 的 CC0 公开示例视频（花朵延时），只是占位成片，
// 不是 Kling 生成的视频，页面上会明确标注“演示模式”。
// 注意：setTimeout 只在开发服务器进程常驻时有效；部署到 Vercel 这类
// Serverless 环境时，函数执行完进程可能被回收，Mock 轮询会停住。
// 正式版必须用数据库 + 队列 / Webhook 来推进任务状态，不能靠 setTimeout。

import { getTask, updateTask } from "./tasks";

const timers = new Set<string>();

export function startMockSimulation(taskId: string): void {
  if (timers.has(taskId)) return;
  timers.add(taskId);
  let progress = 0;
  const tick = () => {
    const task = getTask(taskId);
    if (!task || task.status === "completed" || task.status === "failed") {
      timers.delete(taskId);
      return;
    }
    progress += 8;
    if (progress >= 100) {
      updateTask(taskId, {
        status: "completed",
        progress: 100,
        videoUrl: "/demo.mp4",
      });
      timers.delete(taskId);
      return;
    }
    updateTask(taskId, { status: "processing", progress });
    setTimeout(tick, 2000);
  };
  setTimeout(tick, 2000);
}
