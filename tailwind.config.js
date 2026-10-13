import colors from 'tailwindcss/colors';

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      colors: {
        // `primary-*` was used by several components but never defined, so those buttons rendered without a background.
        primary: colors.blue,
        slate: {
          750: '#293548',
          850: '#151f32',
          950: '#0b1120',
        },
      },
    },
  },
  plugins: [],
};
