import "@fontsource-variable/source-sans-3";
import "./style.css";
export const metadata = {
  title: "ReceiveCheck",
  description: "Purchase order and invoice reconciliation",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
