import type { ReactNode } from "react";

const title = "语言创作 | keylife";
export const metadata = { title, openGraph: { title } };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
