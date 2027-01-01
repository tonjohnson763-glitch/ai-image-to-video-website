import type { ReactNode } from "react";

const title = "图片创作 | keylife";
export const metadata = { title, openGraph: { title } };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
