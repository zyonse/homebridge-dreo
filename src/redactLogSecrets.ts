export function redactLogSecrets(message: string, secrets: string[]) {
  const patterns = secrets.filter(Boolean).sort((a, b) => b.length - a.length)
    .map(secret => secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return patterns.length ? message.replace(new RegExp(patterns.join('|'), 'g'), '[redacted]') : message;
}
