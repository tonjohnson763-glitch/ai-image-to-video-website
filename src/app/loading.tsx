export default function Loading() {
  return (
    <main aria-busy="true" aria-live="polite" className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center px-6 py-20 text-center">
      <div aria-hidden="true" className="h-10 w-10 animate-spin rounded-full border-4 border-[#132F2B]/15 border-t-[#132F2B]" />
      <p className="mt-5 text-sm font-medium opacity-70">正在加载，请稍候…</p>
    </main>
  );
}
