export default {
  poweredByHeader: false,
  ...(process.env.OWNVERO_STANDALONE === '1' ? { output: 'standalone' } : {}),
  devIndicators: false,
  experimental: { cpus: 2 },
  allowedDevOrigins: ['*.preview.chatgpt.site'],
}
