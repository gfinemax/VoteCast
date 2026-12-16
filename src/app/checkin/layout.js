import OperatorLayout from '@/components/OperatorLayout';
import DeskLayout, { viewport as deskViewport } from '../desk/layout';

export const viewport = deskViewport;

export default function Layout({ children }) {
    return (
        <DeskLayout>
            <OperatorLayout area="checkin">{children}</OperatorLayout>
        </DeskLayout>
    );
}
