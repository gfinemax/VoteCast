import '../checkin/checkin.css';

export const viewport = {
    colorScheme: 'only light',
    themeColor: '#ffffff',
};

export default function DeskLayout({ children }) {
    return <div className="desk-light">{children}</div>;
}
