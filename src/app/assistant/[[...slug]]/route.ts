// E-5.2: assistant page removed. Old links 308 to home without forwarding
// any query parameters (may contain private prompts).
export const dynamic = "force-dynamic";
function gone() {
  return new Response(null, { status: 308, headers: { Location: "/" } });
}
export const GET = gone;
export const HEAD = gone;
