// @liwa/ui: the Liwa design system, extracted from Nati's customer UI ("Clean premium") for the business and admin
// apps. Domain-free components, Nati's tokens, logical CSS (RTL-correct), outline focus rings, no `next` dependency.
//
//   Root layout:   import '@liwa/ui/tokens.css'; import '@liwa/ui/base.css';   (business and admin only)
//                  <UiProvider linkComponent={Link}> … <Toaster /> </UiProvider>
//   Icons:         import { IconStore } from '@liwa/ui/icons';
//   Components:    import { Button, Sheet, StatusChip, MoneyText } from '@liwa/ui';
//
// Components that call hooks are client components; pass icons as elements (`icon={<IconStore />}`), not functions.

export { cx } from './cx';
export { UiProvider, useLinkComponent } from './provider';
export type { UiProviderProps } from './provider';
export { useIsDesktop, useMedia, useReducedMotion } from './hooks';

// Actions
export { Button, buttonClass } from './actions/button';
export type { ButtonProps, ButtonSize, ButtonStyle, ButtonVariant } from './actions/button';
export { BackLink, ButtonLink, TextLink } from './actions/links';
export type { BackLinkProps, ButtonLinkProps, TextLinkProps } from './actions/links';
export { IconButton } from './actions/icon-button';
export type { IconButtonProps, IconButtonVariant } from './actions/icon-button';

// Forms
export { Field, useFieldControl } from './forms/field';
export type { FieldControlProps, FieldProps } from './forms/field';
export { Input, SearchField, Select, TextField, Textarea } from './forms/controls';
export type { InputProps, SearchFieldProps, SelectOption, SelectProps, TextFieldProps, TextareaProps } from './forms/controls';
export { Checkbox, Switch, Toggle } from './forms/choices';
export type { CheckboxProps, ToggleProps } from './forms/choices';

// Display
export { Card } from './display/card';
export type { CardProps } from './display/card';
export { StatusBadge, StatusChip } from './display/status-chip';
export type { StatusChipProps } from './display/status-chip';
export { TONES, statusTone } from './display/tones';
export type { Tone } from './display/tones';
export { Badge, BrandMark, CountBadge, DemoBadge } from './display/badges';
export type { BadgeProps, BadgeTone, BrandMarkProps, CountBadgeProps } from './display/badges';
export { Avatar, InitialTile, initialOf, toneFor } from './display/avatar';
export type { AvatarProps, InitialTileProps } from './display/avatar';
export { ProgressSteps, QuantityStepper, Stepper } from './display/stepper';
export type { ProgressStepsProps, QuantityStepperProps } from './display/stepper';

// Feedback
export { Spinner } from './feedback/spinner';
export type { SpinnerProps } from './feedback/spinner';
export { Banner, EmptyState, Notice } from './feedback/messages';
export type { BannerProps, EmptyStateProps, MessageTone, NoticeProps } from './feedback/messages';
export { ErrorBlock, ErrorState } from './feedback/error-state';
export type { ErrorStateProps } from './feedback/error-state';
export { LoadingArea, Skeleton, SkeletonRows, SkeletonText } from './feedback/skeleton';
export type { LoadingAreaProps, SkeletonProps } from './feedback/skeleton';
export { Toaster, toast, useToast } from './toast/toast';
export type { ToastAction, ToastOptions } from './toast/toast';

// Overlays
export { Dialog, Sheet } from './overlays/sheet';
export type { SheetProps, SheetSize, SheetVariant } from './overlays/sheet';
export { ConfirmSheet } from './overlays/confirm-sheet';
export type { ConfirmSheetProps } from './overlays/confirm-sheet';

// Navigation
export { SegmentedControl } from './navigation/segmented';
export type { SegmentOption, SegmentedControlProps } from './navigation/segmented';
export { TabPanel, Tabs } from './navigation/tabs';
export type { TabItem, TabPanelProps, TabsProps } from './navigation/tabs';
export { PageHeader } from './navigation/page-header';
export type { PageHeaderProps } from './navigation/page-header';

// Data
export { Countdown, DateText, Ltr, Money, MoneyText } from './data/text';
export type { CountdownProps, DateTextProps, MoneyTextProps } from './data/text';
export { QrCode, qrPath } from './data/qr-code';
export type { QrCodeProps } from './data/qr-code';
export { DataList, DataTable } from './data/data-table';
export type { Column, DataTableProps } from './data/data-table';
export { MetricCard, MetricGrid } from './data/metric-card';
export type { MetricCardProps } from './data/metric-card';
