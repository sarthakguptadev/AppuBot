/** The avatar gallery's page (gallery.html, `pnpm gallery`): every look and its motion, no computer needed. */
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/geist';
import './index.css';
import { AvatarGallery } from './dev/AvatarGallery';

// light or dark as the system is
const dark = matchMedia('(prefers-color-scheme: dark)');
const apply = () => document.documentElement.classList.toggle('dark', dark.matches);
apply();
dark.addEventListener('change', apply);
createRoot(document.getElementById('root')!).render(<AvatarGallery />);
