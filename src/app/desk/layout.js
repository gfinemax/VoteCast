import '../checkin/checkin.css';
import { DeskInstallProvider } from './InstallHelp';

export const metadata = {
    title: '출석접수 · VoteCast',
    applicationName: '출석접수',
    manifest: '/desk.webmanifest',
    appleWebApp: { capable: true, title: '출석접수', statusBarStyle: 'default' },
    icons: { apple: { url: '/attendance-180.png', sizes: '180x180', type: 'image/png' } },
};

export const viewport = {
    colorScheme: 'only light',
    themeColor: '#064e3b',
};

export default function DeskLayout({ children }) {
    return <div className="desk-light"><DeskInstallProvider>{children}</DeskInstallProvider></div>;
}
