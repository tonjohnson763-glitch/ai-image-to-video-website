import type { ReactNode } from "react";

const title = "无限画布 | keylife";
export const metadata = { title, openGraph: { title } };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
