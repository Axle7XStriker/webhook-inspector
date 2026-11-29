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
      <body className="flex flex-col min-h-screen m-0">
        <header style={{ padding: '1rem', background: '#333', color: '#fff' }}>
          Webhook Inspector
        </header>

        <main className="flex flex-col flex-1">
          {children}
        </main>
        
        <footer style={{ padding: '1rem', background: '#222', color: '#ccc', textAlign: 'center' }}>
          <p>&copy; {new Date().getFullYear()} Webhook Inspector</p>
        </footer>
      </body>
    </html>
  );
}
