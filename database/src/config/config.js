require('dotenv').config()

// Migrations should use the direct (non-pooled) Neon URL when provided.
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL
// Neon (and other hosted Postgres) requires SSL; local Postgres does not.
const useSsl = /sslmode=require|neon\.tech/.test(url || '')

module.exports = {
  development: {
    url,
    dialect: 'postgres',
    dialectOptions: useSsl ? { ssl: { require: true, rejectUnauthorized: true } } : {},
  },
}
