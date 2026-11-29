/** @type {import('tailwindcss').Config} */
const withAlpha = (v) => `rgb(var(${v}) / <alpha-value>)`;

module.exports = {
  content: ['./index.html', './src/**/*.{js,jsx,ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Deep temple-night indigo: navigation, headings, primary actions
        primary: {
          50: '#EEF0FA', 100: '#DCE0F3', 200: '#B9C0E6', 300: '#8C97D1', 400: '#6371BD',
          500: '#4553A6', 600: '#34408C', 700: '#283271', 800: '#1F2758', 900: '#161C3F',
        },
        // Cool neutral greys (text, borders, surfaces)
        secondary: {
          50: '#F6F7FB', 100: '#EDEFF5', 200: '#DFE2EC', 300: '#C6CBDA', 400: '#9AA1B5',
          500: '#6D7590', 600: '#525A73', 700: '#3D4459', 800: '#282D3D', 900: '#171A26',
        },
        success: {
          50: '#ECF7F1', 100: '#D3EEDF', 200: '#A6DCBF', 300: '#70C49A', 400: '#3FA875',
          500: '#1F8A5B', 600: '#18734B', 700: '#145E3E', 800: '#104A31', 900: '#0B3523',
        },
        warning: {
          50: '#FEF7E7', 100: '#FCEBC3', 200: '#F9D98A', 300: '#F5C55A', 400: '#F2B33D',
          500: '#DB961A', 600: '#B47612', 700: '#8C5A10', 800: '#6B450F', 900: '#4D320C',
        },
        danger: {
          50: '#FDEEEE', 100: '#FAD7D7', 200: '#F3AEAE', 300: '#EA7F7F', 400: '#DE5656',
          500: '#C93A3A', 600: '#A92E2E', 700: '#882525', 800: '#691D1D', 900: '#4B1515',
        },
        // Season accent – switched by <html data-season="...">
        accent: {
          DEFAULT: withAlpha('--accent'),
          strong: withAlpha('--accent-strong'),
          soft: withAlpha('--accent-soft'),
          ink: withAlpha('--accent-ink'),
        },
        status: {
          available: '#E3E6EF',
          allotted: '#F2B33D',
          sold: '#5B7FD6',
          paid: '#1F8A5B',
          returned: '#9AA1B5',
        },
      },
      fontFamily: {
        sans: ['"Instrument Sans"', '"Mukta"', 'system-ui', 'sans-serif'],
        hindi: ['"Mukta"', '"Instrument Sans"', 'sans-serif'],
      },
      fontSize: {
        '2xs': ['0.6875rem', { lineHeight: '1rem' }],
      },
      boxShadow: {
        soft: '0 1px 2px rgba(22, 28, 63, 0.06), 0 1px 1px rgba(22, 28, 63, 0.04)',
        medium: '0 4px 12px -2px rgba(22, 28, 63, 0.10), 0 2px 4px rgba(22, 28, 63, 0.05)',
        strong: '0 20px 40px -12px rgba(22, 28, 63, 0.28)',
        ring: '0 0 0 4px rgb(var(--accent) / 0.18)',
      },
      borderRadius: {
        xl: '0.875rem',
      },
    },
  },
  plugins: [],
};
