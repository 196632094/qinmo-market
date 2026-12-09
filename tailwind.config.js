/** @type {import('tailwindcss').Config} */
const withOpacity = (variable) => `rgb(var(${variable}) / <alpha-value>)`;

export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        primary: {
          DEFAULT: withOpacity('--primary-600'),
          50: withOpacity('--primary-50'),
          100: withOpacity('--primary-100'),
          200: withOpacity('--primary-200'),
          300: withOpacity('--primary-300'),
          400: withOpacity('--primary-400'),
          500: withOpacity('--primary-500'),
          600: withOpacity('--primary-600'),
          700: withOpacity('--primary-700'),
          800: withOpacity('--primary-800'),
          900: withOpacity('--primary-900')
        },
        gray: {
          50: '#f8fafc',
          100: '#f1f5f9',
          200: '#e2e8f0',
          300: '#cbd5e1',
          400: '#94a3b8',
          500: '#64748b',
          600: '#475569',
          700: '#334155',
          800: '#1e293b',
          900: '#0f172a',
          950: '#020617'
        }
      },
      fontFamily: {
        sans: [
          'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI',
          'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'sans-serif'
        ]
      },
      boxShadow: {
        soft: '0 10px 35px -18px rgba(15, 23, 42, 0.18)',
        lift: '0 22px 50px -24px rgba(15, 23, 42, 0.28)',
        up: '0 -10px 30px -18px rgba(15, 23, 42, 0.22)'
      },
      transitionTimingFunction: {
        spring: 'cubic-bezier(0.22, 1, 0.36, 1)'
      }
    },
  },
  plugins: [],
}
