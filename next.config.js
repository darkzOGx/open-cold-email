/** @type {import('next').NextConfig} */
const nextConfig = {
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  devIndicators: false,
  serverExternalPackages: ["bullmq", "ioredis", "imapflow", "mailparser", "puppeteer-core", "nodemailer"],
  outputFileTracingIncludes: { "/*": ["./node_modules/.prisma/client/*"] },
};

module.exports = nextConfig;
