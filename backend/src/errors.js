// Last errors shown in the admin "Santé" panel. Kept in memory: on serverless it only covers the current instance.
const errors = []

function recordError(source, message) {
  errors.unshift({ at: new Date().toISOString(), source, message: String(message).slice(0, 300) })
  errors.length = Math.min(errors.length, 10)
}

module.exports = { errors, recordError }
