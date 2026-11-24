/** Whether this browser can give Koel a WebGPU adapter. Used by the popup and the runtime. */
import type { WebGpuState } from "../popup/view";

export async function checkWebGpu(timeoutMs = 4000): Promise<WebGpuState> {
  const gpu = (navigator as Navigator & { gpu?: GPU }).gpu;
  if (!gpu) return { status: "missing", reason: "navigator.gpu is undefined" };
  const timeout = new Promise<null>((r) => setTimeout(() => r(null), timeoutMs));
  try {
    const adapter = await Promise.race([gpu.requestAdapter(), timeout]);
    if (!adapter) return { status: "missing", reason: "no adapter" };
    const info = adapter.info;
    return { status: "ok", adapter: [info?.vendor, info?.architecture].filter(Boolean).join(" ") };
  } catch (e) {
    return { status: "missing", reason: String(e) };
  }
}
