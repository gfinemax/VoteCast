import OperatorLayout from '@/components/OperatorLayout';
import DeskLayout, { metadata as deskMetadata, viewport as deskViewport } from '../desk/layout';

export const metadata = { ...deskMetadata, manifest: '/checkin.webmanifest' };
export const viewport = deskViewport;

export default function Layout({ children }) {
    return (
        <DeskLayout>
            <OperatorLayout area="checkin">{children}</OperatorLayout>
        </DeskLayout>
    );
}
