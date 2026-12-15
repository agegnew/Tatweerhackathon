// Orders board strings (drag cards between New, Preparing, Ready, Done and Cancelled).
import { defineMessages } from '@liwa/i18n';

export const boardCopy = defineMessages({
  en: {
    view: { label: 'View', board: 'Board', list: 'List' },
    boardLabel: 'Orders board',
    columns: { new: 'New', preparing: 'Preparing', ready: 'Ready', done: 'Done', cancelled: 'Cancelled' },
    empty: 'No orders',
    dropHere: 'Drop here',
    move: 'Move',
    moveTitle: 'Move {reference}',
    moved: 'Moved to {column}.',
    cantMove: "Can't move there.",
    open: 'Open order {reference}',
  },
  ar: {
    view: { label: 'العرض', board: 'لوحة', list: 'قائمة' },
    boardLabel: 'لوحة الطلبات',
    columns: { new: 'جديد', preparing: 'قيد التحضير', ready: 'جاهز', done: 'مكتمل', cancelled: 'ملغى' },
    empty: 'لا طلبات',
    dropHere: 'أفلت هنا',
    move: 'نقل',
    moveTitle: 'نقل {reference}',
    moved: 'نُقل إلى {column}.',
    cantMove: 'لا يمكن النقل إلى هنا.',
    open: 'افتح الطلب {reference}',
  },
});
