import type { ReactNode } from "react";

const title = "离线 | keylife";
export const metadata = { title, openGraph: { title }, robots: { index: false, follow: false } };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
