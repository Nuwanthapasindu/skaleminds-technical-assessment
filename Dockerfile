# Development image. A hardened production image (next build, standalone
# output, non-root user) is on the backlog.
FROM node:22-alpine
WORKDIR /app
COPY package*.json prisma.config.ts ./
COPY prisma ./prisma
# postinstall runs `prisma generate`
RUN npm ci
COPY . .
EXPOSE 3000
CMD ["npm", "run", "dev"]
