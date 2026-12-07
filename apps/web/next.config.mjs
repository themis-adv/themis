/** @type {import('next').NextConfig} */
const api = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';
export default {
  reactStrictMode: true,
  poweredByHeader: false,
  async rewrites() {
    // Mesma origem para cookies de sessão: /api/* → API NestJS
    return [{ source: '/api/:path*', destination: `${api}/api/:path*` }];
  },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'same-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    }];
  },
};
