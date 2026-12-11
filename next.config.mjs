export default {
  poweredByHeader: false,
  env: { NEXT_PUBLIC_OWNVERO_DEMO: process.env.NEXT_PUBLIC_OWNVERO_DEMO === '1' ? '1' : '0' },
  ...(process.env.NEXT_PUBLIC_OWNVERO_DEMO === '1'
    ? {
        transpilePackages: ['light-my-request', 'cookie', 'set-cookie-parser'],
        serverExternalPackages: [
          '@electric-sql/pglite',
          '@electric-sql/pglite-socket',
          'pg',
          'fastify',
          '@aws-sdk/client-s3',
          'svix',
        ],
        outputFileTracingIncludes: {
          '/api/**': [
            './deploy/vercel/sample.tar.gz',
            './node_modules/@electric-sql/pglite/dist/*.wasm',
            './node_modules/@electric-sql/pglite/dist/*.data',
          ],
        },
      }
    : {}),
  ...(process.env.OWNVERO_STANDALONE === '1'
    ? { output: 'standalone', outputFileTracingRoot: process.cwd() }
    : {}),
  devIndicators: false,
  experimental: { cpus: 2 },
  allowedDevOrigins: ['*.preview.chatgpt.site'],
}
