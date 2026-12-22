import type React from "react"
import type { Metadata } from "next"
import "@fontsource-variable/playfair-display"
import "@fontsource-variable/source-sans-3"
import "./globals.css"

export const metadata: Metadata = {
  title: "Eco-Coin | Devices and recycling",
  description: "Register devices, review reported health, record recycling and redeem Eco-Coins.",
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
