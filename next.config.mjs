/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    // Always re-fetch dynamic pages on navigation so changes made in one
    // view (note editor) immediately show up in another (kanban, timeline, graph).
    staleTimes: { dynamic: 0 },
  },
  // Database drivers load native code or Node built-ins; keep them out of
  // the server bundle and require them at runtime instead.
  // (three.js and the force-graph packages need no entry here: they are only
  // loaded through next/dynamic with ssr:false, so they never run on the server.
  // Listing the ESM-only react-force-graph-3d makes Turbopack's build fail.)
  serverExternalPackages: ['pg', 'mysql2', 'better-sqlite3', 'yjs'],
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '*.supabase.co',
        pathname: '/storage/v1/object/**',
      },
    ],
  },
}

export default nextConfig
