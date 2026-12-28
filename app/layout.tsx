import type React from "react"
import type { Metadata } from "next"
import "@fontsource-variable/playfair-display"
import "@fontsource-variable/source-sans-3"
import "./globals.css"

export const metadata: Metadata = {
  title: "Eco-Coin — keep the useful things in play",
  description: "A personal device record for reported health, owner-entered recycling history and evaluation points.",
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
