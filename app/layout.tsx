import type React from "react"
import type { Metadata } from "next"
import "@fontsource-variable/host-grotesk"
import "@fontsource-variable/playfair-display"
import "@fontsource-variable/source-sans-3"
import "./globals.css"

export const metadata: Metadata = {
  title: "Eco-Coin — a device record with the source shown",
  description: "Keep device readings, self-reported recycling and nontransferable account points in one private record.",
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" className="antialiased">
      <body className="font-sans">
        {children}
      </body>
    </html>
  )
}
