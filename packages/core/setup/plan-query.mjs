#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const [, , file, key] = process.argv;
try {
  const value = JSON.parse(readFileSync(file, 'utf8'));
  const result = String(key || '').split('.').reduce((current, part) => (current == null ? current : current[part]), value);
  if (result === undefined || result === null) process.exit(3);
  process.stdout.write(String(result));
  process.exit(0);
} catch {
  process.exit(2);
}
