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
          <h1 className="wrap brand">
            <span className="mark" aria-hidden="true">&gt;_</span>
            <span>Webhook Inspector</span>
          </h1>
        </header>
        <main id="inspector" tabIndex={-1}>{children}</main>
      </body>
    </html>
  );
}
