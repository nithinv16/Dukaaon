import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text, Card, ProgressBar, IconButton } from 'react-native-paper';
import { OrderStatus } from '../../types/orders';
import { useLanguage } from '../../contexts/LanguageContext';
import { orderStatusLabel } from '../../constants/orderStatus';
import { translateNow } from '../../utils/userFacingError';
import { RADIUS, SF, TYPE } from '../../constants/shopfront';
import { DisplayText } from '../shopfront/DisplayText';
import { formatOrderDate } from './orderFormat';

interface OrderTrackingProps {
  status: OrderStatus;
  orderNumber: string;
  estimatedDelivery?: string;
}

const statusOrder: OrderStatus[] = [
  'pending',
  'confirmed',
  'processing',
  'shipped',
  'delivered'
];

// English labels come from constants/orderStatus (bundled translations).
const statusLabel = (status: string) => translateNow(orderStatusLabel(status));

export function OrderTracking({ status, orderNumber, estimatedDelivery }: OrderTrackingProps) {
  const { currentLanguage } = useLanguage();
  // 'placed' (checkout) is the same step as 'pending'.
  const currentStatusIndex = statusOrder.indexOf(status === 'placed' ? 'pending' : status);
  const progress = currentStatusIndex >= 0 ? (currentStatusIndex + 1) / statusOrder.length : 0;

  return (
    <Card style={styles.card} mode="outlined">
      <Card.Content>
        <View style={styles.header}>
          <DisplayText style={styles.title}>{translateNow('Order')} #{orderNumber}</DisplayText>
          <Text style={styles.status}>
            {statusLabel(status)}
          </Text>
        </View>

        <ProgressBar 
          progress={progress} 
          color={SF.awning}
          style={styles.progressBar}
        />

        <View style={styles.statusSteps}>
          {statusOrder.map((step, index) => (
            <View 
              key={step} 
              style={[
                styles.step,
                index <= currentStatusIndex && styles.activeStep
              ]}
            >
              <IconButton
                icon={index <= currentStatusIndex ? 'check-circle' : 'circle-outline'}
                size={24}
                iconColor={index <= currentStatusIndex ? SF.awning : SF.ink2}
              />
              <Text
                style={[
                  styles.stepLabel,
                  index <= currentStatusIndex && styles.activeStepLabel
                ]}
              >
                {statusLabel(step)}
              </Text>
            </View>
          ))}
        </View>

        {estimatedDelivery && (
          <Text style={styles.estimatedDelivery}>
            {translateNow('Expected delivery')}: {formatOrderDate(estimatedDelivery, currentLanguage)}
          </Text>
        )}
      </Card.Content>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    marginBottom: 16,
    backgroundColor: SF.paper,
    borderColor: SF.line,
    borderRadius: RADIUS.lg,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    marginBottom: 16,
  },
  title: {
    ...TYPE.priceSm,
    color: SF.cocoa,
    marginRight: 8,
  },
  status: {
    color: SF.awning,
    fontSize: 16,
    fontWeight: '700',
  },
  progressBar: {
    height: 4,
    borderRadius: 2,
    marginBottom: 16,
    backgroundColor: SF.line,
  },
  statusSteps: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  step: {
    flex: 1,
    alignItems: 'center',
  },
  activeStep: {
    opacity: 1,
  },
  stepLabel: {
    textAlign: 'center',
    fontSize: 14,
    color: SF.ink2,
    marginTop: -8,
  },
  activeStepLabel: {
    color: SF.cocoa,
    fontWeight: '600',
  },
  estimatedDelivery: {
    textAlign: 'center',
    marginTop: 16,
    fontSize: 16,
    fontWeight: '600',
    color: SF.cocoa,
  },
});
