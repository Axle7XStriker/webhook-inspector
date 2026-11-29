import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Webhook Inspector",
  description: "A developer tool to inspect, replay, debug, and test webhooks.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#inspector">Skip to inspector</a>
        <header className="site-header">
          <h1>Webhook Inspector</h1>
          <p>Capture, inspect, and replay webhooks.</p>
        </header>
        <main id="inspector" tabIndex={-1}>{children}</main>
      </body>
    </html>
  );
}
