/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    unoptimized: true,
  },
  serverExternalPackages: ['mongodb-memory-server', 'mongoose'],
}

export default nextConfig
