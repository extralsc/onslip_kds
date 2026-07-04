import type { Config } from 'tailwindcss';

export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      // Max 3 semantic colors on a station screen (PROJECT.md).
      colors: {
        fire: '#f59e0b', // FIRE NOW / attention (amber)
        go: '#16a34a', // done / go (green)
        warn: '#eab308', // unmapped / comment (yellow)
      },
    },
  },
  plugins: [],
} satisfies Config;
