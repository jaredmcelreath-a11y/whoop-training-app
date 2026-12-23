import type { Metadata, Viewport } from "next";
import { THEME_SCRIPT, themeColor } from "@/lib/ui/theme";
import { ThemeSync } from "@/components/theme-sync";
import { appConfig } from "@/lib/app-config";
import "./globals.css";
import { getWearable } from "@/lib/wearable";

// Read at build time; each deployment builds with its own APP_NAME / APP_ACCENT.
const { name, accent, wearable } = appConfig();

export const metadata: Metadata = {
  title: name,
  description: `Personal training dashboard built on ${getWearable(wearable).label} data.`,
  appleWebApp: { capable: true, title: name, statusBarStyle: "black-translucent" },
  icons: {
    icon: [
      { url: "/icons/icon.svg", type: "image/svg+xml" },
      { url: "/icons/favicon-32.png", type: "image/png" },
    ],
    apple: "/icons/apple-touch-icon.png",
  },
  // Next emits only the newer mobile-web-app-capable; older iOS reads this one.
  other: { "apple-mobile-web-app-capable": "yes" },
};

export const viewport: Viewport = {
  themeColor: themeColor("dark"),
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The theme script sets data-theme before first paint, so React must not fight it.
    // APP_ACCENT (a validated #rrggbb) overrides the stylesheet accent in the dark themes.
    <html
      lang="en"
      data-theme="dark"
      suppressHydrationWarning
      style={accent ? ({ "--accent": accent } as React.CSSProperties) : undefined}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <ThemeSync />
        {children}
      </body>
    </html>
  );
}
