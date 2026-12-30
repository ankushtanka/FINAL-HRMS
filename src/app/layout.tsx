import type { Metadata } from 'next';
import '@/app/globals.css';

export const metadata: Metadata = {
  title: 'Infinitive Cloud — Enterprise HR Suite',
  description: 'Infinitive Cloud Enterprise Management System & HR Operations Platform',
  icons: {
    icon: '/infinitive-cloud-icon.png',
    shortcut: '/infinitive-cloud-icon.png',
    apple: '/infinitive-cloud-icon.png',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="bg-slate-50 text-slate-900 font-sans antialiased min-h-screen flex flex-col">
        <div className="flex min-h-screen flex-col">
          <div className="flex-1">{children}</div>
          <footer className="w-full border-t border-slate-200 bg-white/90 px-4 py-2 text-center text-[10px] font-medium tracking-wide text-slate-500">
            Design &amp; Develop by Infinitive Cloud Pvt Ltd
          </footer>
        </div>
      </body>
    </html>
  );
}
