import type { Config } from 'tailwindcss';

export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Softened dark palette (research-based): no pure black, elevation via
        // progressively lighter surfaces, soft off-white text, desaturated accents.
        neutral: {
          50: '#f6f7f9',
          100: '#eceef1', // high-emphasis text (soft white)
          200: '#d5d8dd',
          300: '#b4b8c0',
          400: '#979ca6', // medium-emphasis text (WCAG AA on cards)
          500: '#888d97', // low-emphasis secondary text (WCAG AA on cards)
          600: '#5f6570', // dots, subtle marks, empty-state text
          700: '#383d46', // strong borders
          800: '#2b2e36', // hairline border / elevated surface (soft edge on cards)
          900: '#202228', // cards — a gentle step above the base
          950: '#1a1b1f', // page base — lifted off pure black
        },
        fire: '#fbbf24', // amber-400 — attention / fire / cooking
        go: '#34d399', // emerald-400 — ready / done / go
        warn: '#facc15', // yellow-400 — unmapped / comment
      },
    },
  },
  plugins: [],
} satisfies Config;
