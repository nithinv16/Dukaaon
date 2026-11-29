/**
 * ActiveCreditsDisplay - Component for displaying active credits
 *
 * Implements Requirements 4.8:
 * - Show outstanding balance
 * - Display next payment date (with a clear overdue warning)
 * - Show payment history
 *
 * Prepayment: there is no real payment step for paying early yet
 * (CreditService.makePrepayment used to record a fake 'success' row and now
 * throws). Until a real flow exists the card asks the retailer to call support.
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  FlatList,
  ActivityIndicator,
  Alert,
  Modal,
  RefreshControl,
} from 'react-native';
import {
  CreditService,
  CreditPayment,
  CreditPaymentHistory,
  formatCurrency,
} from '../../services/credit/CreditService';
import { ServiceError } from '../../services/errors';
import { useAuthStore } from '../../store/auth';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { callSupport } from '../../constants/support';
import { classifyError, translateNow, userFacingError, withTimeout } from '../../utils/userFacingError';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';
import { DisplayText } from '../shopfront/DisplayText';

// ============================================================================
// Type Definitions
// ============================================================================

interface ActiveCreditsDisplayProps {
  onRefresh?: () => void;
}

interface CreditWithHistory extends CreditPayment {
  paymentHistory?: CreditPaymentHistory[];
  wholesalerName?: string;
}

// Plain words instead of finance jargon (EMI, p.a., mandate). Bundled
// translations live in constants/translations/account.ts.
const CREDIT_TEXTS = {
  title: 'Your Credit',
  subtitle: 'How much you owe and when to pay',
  totalOutstanding: 'Total amount to pay',
  activeCount: 'Active credits: {count}',
  credit: 'Credit',
  amountLeft: 'Amount left to pay',
  paidOf: '{paid} paid out of {total}',
  nextPaymentDate: 'Next payment date',
  today: 'Today',
  tomorrow: 'Tomorrow',
  inDays: 'In {days} days',
  amountToPay: 'Amount to pay',
  everyDay: 'every day',
  everyWeek: 'every week',
  everyMonth: 'every month',
  interestPerYear: 'Interest per year',
  startedOn: 'Started on',
  paymentHistory: 'Payment History',
  payEarly: 'To pay early, call support',
  overdue: 'Overdue by {days} days — please pay or call us',
  callSupport: 'Call Support',
  statusActive: 'Active',
  statusPendingMandate: 'Auto-pay not set up yet',
  statusCompleted: 'Fully paid',
  statusDefaulted: 'Payment missed',
  noActiveCredits: 'No Active Credits',
  noActiveCreditsHint: 'You have no credit to repay right now.',
  loading: 'Loading your credit...',
  loadFailed: 'Could not load your credit details. Please try again.',
  historyFailed: 'Could not load payment history. Please try again.',
  retry: 'Retry',
  error: 'Error',
  close: 'Close',
  noPayments: 'No payments recorded yet',
  paid: 'Paid',
  failed: 'Failed',
  paymentPending: 'Payment pending',
  notSet: 'Not set',
};

/** ServiceError.userMessage when it is a real message, else the standard plain wording. */
function creditErrorMessage(error: unknown, fallbackEnglish: string): string {
  if (classifyError(error) === 'other' && error instanceof ServiceError && error.userMessage) {
    return translateNow(error.userMessage);
  }
  return userFacingError(error, fallbackEnglish);
}

// ============================================================================
// Component
// ============================================================================

export const ActiveCreditsDisplay: React.FC<ActiveCreditsDisplayProps> = ({
  onRefresh,
}) => {
  const { user } = useAuthStore();
  const { t } = useInstantTranslation(CREDIT_TEXTS);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeCredits, setActiveCredits] = useState<CreditWithHistory[]>([]);
  const [totalOutstanding, setTotalOutstanding] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // Payment history modal state
  const [historyModalVisible, setHistoryModalVisible] = useState(false);
  const [selectedCreditHistory, setSelectedCreditHistory] = useState<CreditPaymentHistory[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Load active credits data
  const loadData = useCallback(async () => {
    if (!user?.id) {
      setLoading(false);
      setRefreshing(false);
      return;
    }

    try {
      setError(null);
      // Fetch active credits and total outstanding in parallel
      const [credits, outstanding] = await withTimeout(
        Promise.all([
          CreditService.getActiveCreditPayments(user.id),
          CreditService.getTotalOutstanding(user.id),
        ]),
        15000
      );

      setActiveCredits(credits);
      setTotalOutstanding(outstanding);
    } catch (err) {
      console.error('[ActiveCreditsDisplay] Error loading data:', err);
      setError(creditErrorMessage(err, CREDIT_TEXTS.loadFailed));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user?.id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadData();
    onRefresh?.();
  }, [loadData, onRefresh]);

  // Load payment history for a specific credit
  const loadPaymentHistory = async (creditPaymentId: string) => {
    setLoadingHistory(true);
    try {
      const history = await withTimeout(CreditService.getPaymentHistory(creditPaymentId), 15000);
      setSelectedCreditHistory(history);
      setHistoryModalVisible(true);
    } catch (err) {
      console.error('[ActiveCreditsDisplay] Error loading history:', err);
      Alert.alert(t.error, creditErrorMessage(err, CREDIT_TEXTS.historyFailed));
    } finally {
      setLoadingHistory(false);
    }
  };

  // Format date for display
  const formatDate = (dateString: string | undefined) => {
    if (!dateString) return t.notSet;
    return new Date(dateString).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  };

  // Status chip colours: text on a light ground, all >= 4.5:1.
  const getStatusColor = (status: string) => {
    switch (status) {
      case 'active':
        return SF.save;
      case 'pending_mandate':
        return SF.awning;
      case 'completed':
        return SF.save;
      case 'defaulted':
        return SF.danger;
      default:
        return SF.ink2;
    }
  };

  const getStatusLabel = (status: string) => {
    switch (status) {
      case 'active':
        return t.statusActive;
      case 'pending_mandate':
        return t.statusPendingMandate;
      case 'completed':
        return t.statusCompleted;
      case 'defaulted':
        return t.statusDefaulted;
      default:
        return status;
    }
  };

  const getPeriodLabel = (period: string) => {
    switch (period) {
      case 'daily':
        return t.everyDay;
      case 'weekly':
        return t.everyWeek;
      default:
        return t.everyMonth;
    }
  };

  // Render total outstanding summary
  const renderSummary = () => {
    if (activeCredits.length === 0) return null;

    return (
      <View style={styles.summaryContainer}>
        <Text style={styles.summaryLabel}>{t.totalOutstanding}</Text>
        <DisplayText style={styles.summaryValue}>{formatCurrency(totalOutstanding)}</DisplayText>
        <Text style={styles.summarySubtext}>
          {t.activeCount.replace('{count}', String(activeCredits.length))}
        </Text>
      </View>
    );
  };

  // Render individual credit item
  const renderCreditItem = ({ item, index }: { item: CreditWithHistory; index: number }) => {
    const daysUntilPayment = item.next_payment_date
      ? Math.ceil((new Date(item.next_payment_date).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
      : null;
    const isOverdue =
      daysUntilPayment !== null &&
      daysUntilPayment < 0 &&
      item.outstanding_amount > 0 &&
      item.status !== 'completed';
    const paidAmount = item.total_repayment - item.outstanding_amount;
    const paidPercent = item.total_repayment > 0
      ? Math.max(0, Math.min(100, (paidAmount / item.total_repayment) * 100))
      : 0;
    const statusColor = getStatusColor(item.status);

    return (
      <View style={[styles.creditItem, index > 0 && styles.creditItemDivider]}>
        {/* Overdue warning stays red and comes first. */}
        {isOverdue && (
          <View style={styles.overdueBanner} accessibilityRole="alert">
            <View style={styles.overdueRow}>
              <MaterialCommunityIcons name="alert-circle" size={22} color={SF.paper} />
              <Text style={styles.overdueText}>
                {t.overdue.replace('{days}', String(Math.abs(daysUntilPayment!)))}
              </Text>
            </View>
            <Pressable
              style={styles.overdueCallButton}
              android_ripple={{ color: SF.cream2 }}
              onPress={callSupport}
              accessibilityRole="button"
              accessibilityLabel={t.callSupport}
            >
              <MaterialCommunityIcons name="phone" size={20} color={SF.danger} />
              <DisplayText style={styles.overdueCallText}>{t.callSupport}</DisplayText>
            </Pressable>
          </View>
        )}

        {/* Header with status */}
        <View style={styles.creditHeader}>
          <View style={styles.creditTitleContainer}>
            <Text style={styles.creditTitle}>{item.wholesalerName || t.credit}</Text>
            <Text style={styles.creditId}>#{item.id.slice(0, 8)}</Text>
          </View>
          <View style={[styles.statusBadge, item.status === 'pending_mandate' && styles.statusBadgeCream]}>
            <Text style={[styles.statusText, { color: statusColor }]}>{getStatusLabel(item.status)}</Text>
          </View>
        </View>

        {/* Outstanding Balance */}
        <View style={styles.balanceContainer}>
          <Text style={styles.balanceLabel}>{t.amountLeft}</Text>
          <DisplayText style={styles.balanceValue}>{formatCurrency(item.outstanding_amount)}</DisplayText>
          <View style={styles.progressContainer}>
            <View style={[styles.progressBar, { width: `${paidPercent}%` }]} />
          </View>
          <Text style={styles.progressText}>
            {t.paidOf
              .replace('{paid}', formatCurrency(paidAmount))
              .replace('{total}', formatCurrency(item.total_repayment))}
          </Text>
        </View>

        {/* Payment Details */}
        <View style={styles.detailsContainer}>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>{t.nextPaymentDate}</Text>
            <View style={styles.detailValueContainer}>
              <Text style={[styles.detailValue, isOverdue && { color: SF.danger }]}>
                {formatDate(item.next_payment_date)}
              </Text>
              {daysUntilPayment !== null && daysUntilPayment >= 0 && (
                <Text style={[
                  styles.daysUntilPayment,
                  daysUntilPayment <= 3 && styles.daysUntilPaymentUrgent,
                ]}>
                  {daysUntilPayment === 0 ? t.today :
                   daysUntilPayment === 1 ? t.tomorrow :
                   t.inDays.replace('{days}', String(daysUntilPayment))}
                </Text>
              )}
            </View>
          </View>

          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>{t.amountToPay}</Text>
            <Text style={styles.detailValue}>
              <DisplayText style={styles.detailAmount}>{formatCurrency(item.emi_amount)}</DisplayText> {getPeriodLabel(item.repayment_period)}
            </Text>
          </View>

          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>{t.interestPerYear}</Text>
            <Text style={styles.detailValue}>{item.interest_rate}%</Text>
          </View>

          <View style={[styles.detailRow, styles.detailRowLast]}>
            <Text style={styles.detailLabel}>{t.startedOn}</Text>
            <Text style={styles.detailValue}>{formatDate(item.created_at)}</Text>
          </View>
        </View>

        {/* Action Buttons */}
        <View style={styles.actionsContainer}>
          <Pressable
            style={styles.historyButton}
            android_ripple={{ color: SF.cream2 }}
            onPress={() => loadPaymentHistory(item.id)}
            disabled={loadingHistory}
            accessibilityRole="button"
            accessibilityLabel={t.paymentHistory}
            accessibilityState={{ busy: loadingHistory, disabled: loadingHistory }}
          >
            {loadingHistory ? (
              <ActivityIndicator color={SF.awning} size="small" />
            ) : (
              <>
                <MaterialCommunityIcons name="history" size={22} color={SF.awning} />
                <Text style={styles.historyButtonText}>{t.paymentHistory}</Text>
              </>
            )}
          </Pressable>

          {item.status === 'active' && item.outstanding_amount > 0 && !isOverdue && (
            <Pressable
              style={styles.prepayButton}
              android_ripple={{ color: SF.cream2 }}
              onPress={callSupport}
              accessibilityRole="button"
              accessibilityLabel={t.payEarly}
            >
              <MaterialCommunityIcons name="phone-outline" size={22} color={SF.awning} />
              <Text style={styles.prepayButtonText}>{t.payEarly}</Text>
            </Pressable>
          )}
        </View>
      </View>
    );
  };

  // Render empty state
  const renderEmptyState = () => (
    <View style={styles.emptyContainer}>
      <View style={styles.emptyWell}>
        <MaterialCommunityIcons name="credit-card-outline" size={30} color={SF.awning} />
      </View>
      <DisplayText style={styles.emptyTitle}>{t.noActiveCredits}</DisplayText>
      <Text style={styles.emptySubtext}>{t.noActiveCreditsHint}</Text>
    </View>
  );

  const historyStatusLabel = (status: CreditPaymentHistory['status']) =>
    status === 'success' ? t.paid : status === 'failed' ? t.failed : t.paymentPending;

  const historyStatusIcon = (status: CreditPaymentHistory['status']) =>
    status === 'success' ? 'check-circle' : status === 'failed' ? 'close-circle' : 'clock-outline';

  const historyStatusColor = (status: CreditPaymentHistory['status']) =>
    status === 'success' ? SF.save : status === 'failed' ? SF.danger : SF.awning;

  // Render payment history modal
  const renderHistoryModal = () => (
    <Modal
      visible={historyModalVisible}
      transparent
      animationType="slide"
      onRequestClose={() => setHistoryModalVisible(false)}
    >
      <View style={styles.modalOverlay}>
        <View style={[styles.modalContent, styles.historyModalContent]}>
          <View style={styles.historyModalHeader}>
            <DisplayText style={styles.modalTitle}>{t.paymentHistory}</DisplayText>
            <Pressable
              style={styles.closeButton}
              android_ripple={{ color: SF.cream2, borderless: true }}
              onPress={() => setHistoryModalVisible(false)}
              accessibilityRole="button"
              accessibilityLabel={t.close}
            >
              <MaterialCommunityIcons name="close" size={26} color={SF.cocoa} />
            </Pressable>
          </View>

          {selectedCreditHistory.length === 0 ? (
            <View style={styles.emptyHistoryContainer}>
              <Text style={styles.emptyHistoryText}>{t.noPayments}</Text>
            </View>
          ) : (
            <FlatList
              data={selectedCreditHistory}
              keyExtractor={(item) => item.id}
              renderItem={({ item }) => (
                <View style={styles.historyItem}>
                  <View style={styles.historyItemLeft}>
                    <DisplayText style={styles.historyAmount}>{formatCurrency(item.amount)}</DisplayText>
                    <Text style={styles.historyDate}>{formatDate(item.payment_date)}</Text>
                  </View>
                  <View style={styles.historyItemRight}>
                    <View style={styles.historyStatusBadge}>
                      <MaterialCommunityIcons
                        name={historyStatusIcon(item.status)}
                        size={16}
                        color={historyStatusColor(item.status)}
                      />
                      <Text style={[styles.historyStatusText, { color: historyStatusColor(item.status) }]}>
                        {historyStatusLabel(item.status)}
                      </Text>
                    </View>
                    {item.transaction_id && (
                      <Text style={styles.historyTransactionId}>
                        {item.transaction_id.slice(0, 12)}...
                      </Text>
                    )}
                  </View>
                </View>
              )}
              style={styles.historyList}
            />
          )}
        </View>
      </View>
    </Modal>
  );

  // Loading state
  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={SF.awning} />
        <Text style={styles.loadingText}>{t.loading}</Text>
      </View>
    );
  }

  // Error state
  if (error) {
    return (
      <View style={styles.errorContainer}>
        <Text style={styles.errorText}>{error}</Text>
        <Pressable
          style={styles.retryButton}
          android_ripple={{ color: 'rgba(255,255,255,0.25)' }}
          onPress={() => {
            setLoading(true);
            loadData();
          }}
          accessibilityRole="button"
        >
          <DisplayText style={styles.retryButtonText}>{t.retry}</DisplayText>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <DisplayText style={styles.sectionTitle} accessibilityRole="header">{t.title}</DisplayText>
      <Text style={styles.sectionSubtitle}>{t.subtitle}</Text>

      {renderSummary()}

      <FlatList
        data={activeCredits}
        renderItem={renderCreditItem}
        keyExtractor={(item) => item.id}
        ListEmptyComponent={renderEmptyState}
        scrollEnabled={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            colors={[SF.awning]}
          />
        }
      />

      {renderHistoryModal()}
    </View>
  );
};

// ============================================================================
// Styles
// ============================================================================

const styles = StyleSheet.create({
  // A plain section of the Loans screen (lists, not cards).
  container: {
    backgroundColor: SF.paper,
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.lg,
    paddingBottom: SPACE.sm,
  },
  loadingContainer: {
    padding: 40,
    alignItems: 'center',
  },
  loadingText: {
    ...TYPE.body,
    marginTop: 12,
    color: SF.ink2,
  },
  errorContainer: {
    padding: SPACE.xl,
    alignItems: 'center',
  },
  errorText: {
    ...TYPE.body,
    color: SF.danger,
    marginBottom: 12,
    textAlign: 'center',
  },
  retryButton: {
    backgroundColor: SF.awning,
    paddingHorizontal: SPACE.xl,
    minHeight: 52,
    minWidth: 160,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADIUS.lg,
    overflow: 'hidden',
  },
  retryButtonText: {
    ...TYPE.button,
    color: SF.paper,
  },
  sectionTitle: {
    fontSize: 20,
    lineHeight: 26,
    color: SF.cocoa,
  },
  sectionSubtitle: {
    ...TYPE.meta,
    color: SF.ink2,
    marginBottom: SPACE.md,
  },
  summaryContainer: {
    backgroundColor: SF.cream,
    borderRadius: RADIUS.lg,
    padding: SPACE.lg,
    marginBottom: SPACE.sm,
  },
  summaryLabel: {
    ...TYPE.label,
    color: SF.cocoa,
  },
  summaryValue: {
    fontSize: 30,
    lineHeight: 38,
    color: SF.cocoa,
  },
  summarySubtext: {
    ...TYPE.meta,
    color: SF.ink,
  },
  creditItem: {
    paddingVertical: SPACE.lg,
  },
  creditItemDivider: {
    borderTopWidth: 6,
    borderTopColor: SF.wash,
  },
  overdueBanner: {
    backgroundColor: SF.danger,
    borderRadius: RADIUS.md,
    padding: SPACE.md,
    marginBottom: SPACE.md,
  },
  overdueRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 10,
  },
  overdueText: {
    ...TYPE.bodyStrong,
    color: SF.paper,
    flex: 1,
    marginLeft: SPACE.sm,
  },
  overdueCallButton: {
    backgroundColor: SF.paper,
    minHeight: 52,
    borderRadius: RADIUS.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE.lg,
    gap: SPACE.sm,
    overflow: 'hidden',
  },
  overdueCallText: {
    ...TYPE.button,
    color: SF.danger,
  },
  creditHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: SPACE.md,
  },
  creditTitleContainer: {
    flex: 1,
    marginRight: SPACE.sm,
  },
  creditTitle: {
    ...TYPE.bodyStrong,
    fontSize: 17,
    color: SF.cocoa,
  },
  creditId: {
    ...TYPE.meta,
    color: SF.ink2,
    marginTop: 2,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    backgroundColor: SF.wash,
    maxWidth: '50%',
  },
  statusBadgeCream: {
    backgroundColor: SF.cream,
  },
  statusText: {
    ...TYPE.label,
    fontSize: 14,
  },
  balanceContainer: {
    marginBottom: SPACE.sm,
  },
  balanceLabel: {
    ...TYPE.meta,
    color: SF.ink2,
  },
  balanceValue: {
    fontSize: 26,
    lineHeight: 32,
    color: SF.cocoa,
    marginBottom: SPACE.sm,
  },
  progressContainer: {
    height: 8,
    backgroundColor: SF.line,
    borderRadius: 4,
    overflow: 'hidden',
    marginBottom: 6,
  },
  progressBar: {
    height: '100%',
    backgroundColor: SF.save,
    borderRadius: 4,
  },
  progressText: {
    ...TYPE.meta,
    color: SF.ink2,
  },
  detailsContainer: {
    marginBottom: SPACE.md,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 48,
    paddingVertical: SPACE.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: SF.line,
  },
  detailRowLast: {
    borderBottomWidth: 0,
  },
  detailLabel: {
    ...TYPE.meta,
    color: SF.ink2,
    flex: 1,
    marginRight: SPACE.sm,
  },
  detailValueContainer: {
    alignItems: 'flex-end',
  },
  detailValue: {
    ...TYPE.bodyStrong,
    color: SF.cocoa,
    textAlign: 'right',
    flexShrink: 1,
  },
  detailAmount: {
    fontSize: 18,
    lineHeight: 22,
    color: SF.cocoa,
  },
  daysUntilPayment: {
    ...TYPE.meta,
    color: SF.save,
    marginTop: 2,
  },
  daysUntilPaymentUrgent: {
    color: SF.awning,
    fontWeight: '700',
  },
  actionsContainer: {
    gap: SPACE.sm,
  },
  historyButton: {
    backgroundColor: SF.paper,
    minHeight: 52,
    paddingVertical: 10,
    paddingHorizontal: SPACE.md,
    borderRadius: RADIUS.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: SF.line,
    gap: SPACE.sm,
    overflow: 'hidden',
  },
  historyButtonText: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.cocoa,
  },
  prepayButton: {
    backgroundColor: SF.paper,
    minHeight: 52,
    paddingVertical: 10,
    paddingHorizontal: SPACE.md,
    borderRadius: RADIUS.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: SF.line,
    gap: SPACE.sm,
    overflow: 'hidden',
  },
  prepayButtonText: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.cocoa,
    textAlign: 'center',
    flexShrink: 1,
  },
  emptyContainer: {
    paddingVertical: SPACE.xl,
    alignItems: 'center',
  },
  emptyWell: {
    width: 64,
    height: 64,
    borderRadius: RADIUS.xl,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACE.md,
  },
  emptyTitle: {
    fontSize: 18,
    lineHeight: 24,
    color: SF.cocoa,
    marginBottom: 4,
  },
  emptySubtext: {
    ...TYPE.body,
    color: SF.ink2,
    textAlign: 'center',
  },

  // Modal styles
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(46, 33, 29, 0.5)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: SF.paper,
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    padding: SPACE.lg,
    paddingBottom: SPACE.xl,
    maxHeight: '80%',
  },
  historyModalContent: {
    minHeight: '50%',
  },
  historyModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACE.sm,
  },
  modalTitle: {
    fontSize: 20,
    lineHeight: 26,
    color: SF.cocoa,
    flex: 1,
  },
  closeButton: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // History modal styles
  historyList: {
    maxHeight: 400,
  },
  historyItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 56,
    paddingVertical: SPACE.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: SF.line,
  },
  historyItemLeft: {
    flex: 1,
  },
  historyAmount: {
    fontSize: 18,
    lineHeight: 22,
    color: SF.cocoa,
  },
  historyDate: {
    ...TYPE.meta,
    color: SF.ink2,
    marginTop: 2,
  },
  historyItemRight: {
    alignItems: 'flex-end',
  },
  historyStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    backgroundColor: SF.wash,
  },
  historyStatusText: {
    ...TYPE.label,
    fontSize: 14,
  },
  historyTransactionId: {
    ...TYPE.meta,
    color: SF.ink2,
    marginTop: 4,
  },
  emptyHistoryContainer: {
    padding: 40,
    alignItems: 'center',
  },
  emptyHistoryText: {
    ...TYPE.body,
    color: SF.ink2,
  },
});

export default ActiveCreditsDisplay;
