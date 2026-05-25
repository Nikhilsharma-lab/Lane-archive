/** @type {import('next').NextConfig} */
const nextConfig = {
  devIndicators: false,
  serverExternalPackages: ['postgres'],
};

module.exports = nextConfig;

// touch-bypass for (af) deploy 2026-05-22 — 462f95e cumulative-diff trigger


