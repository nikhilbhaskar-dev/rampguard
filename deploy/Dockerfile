# Builds three images from one file. Run it from the project root:
#   docker build -f deploy/Dockerfile --target api .
# Targets: api, shop, web.

FROM node:22-alpine AS build
RUN npm install --global pnpm@10.17.1
WORKDIR /repo
# Downloading packages needs only the lockfile, so Docker reuses this step until it changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --offline --frozen-lockfile && pnpm build:packages && pnpm --filter "./apps/*" build
# "deploy" copies one app with only the packages it needs to run, without test or build tools.
RUN pnpm --filter @rampguard/api deploy --prod --legacy /out/api \
 && pnpm --filter @rampguard/demo-shop deploy --prod --legacy /out/shop

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
# Not root: a bug in the app should not control the whole container.
USER node

FROM runtime AS api
COPY --from=build /out/api/package.json ./
COPY --from=build /out/api/node_modules ./node_modules
COPY --from=build /out/api/migrations ./migrations
COPY --from=build /out/api/dist ./dist
CMD ["node", "dist/server.js"]

FROM runtime AS shop
COPY --from=build /out/shop/package.json ./
COPY --from=build /out/shop/node_modules ./node_modules
COPY --from=build /out/shop/dist ./dist
CMD ["node", "dist/server/index.js"]

FROM nginx:stable-alpine AS web
# Certificates are kept in a volume here, and Nginx's worker must be able to write them.
RUN mkdir -p /var/lib/nginx/acme && chown nginx:nginx /var/lib/nginx/acme && rm /etc/nginx/conf.d/default.conf
COPY deploy/nginx/nginx.conf /etc/nginx/nginx.conf
COPY deploy/nginx/site.conf.template /etc/nginx/templates/site.conf.template
COPY --from=build /repo/apps/dashboard/dist /srv/dashboard
