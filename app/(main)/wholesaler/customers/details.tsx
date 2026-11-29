import React, { useState, useEffect } from 'react';
import { View, StyleSheet, ScrollView, ActivityIndicator } from 'react-native';
import { Text, Card, IconButton, Button, Divider, List } from 'react-native-paper';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { supabase } from '../../../../services/supabase/supabase';
import { useAuthStore } from '../../../../store/auth';
import { useLanguage } from '../../../../contexts/LanguageContext';
import { translationService } from '../../../../services/translationService';
import { userFacingError, translateNow } from '../../../../utils/userFacingError';

interface CustomerDetails {
  id: string;
  business_name: string;
  owner_name: string;
  phone_number: string;
  email?: string;
  address: string;
  gst_number?: string;
  registration_date: string;
  stats: {
    total_orders: number;
    total_spent: number;
    average_order_value: number;
    last_order_date: string;
  };
}

export default function CustomerDetails() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((state) => state.user);
  const { currentLanguage } = useLanguage();
  const [customer, setCustomer] = useState<CustomerDetails | null>(null);
  const [loading, setLoading] = useState(true); // Start true so nothing flashes before the first load.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [translations, setTranslations] = useState({
    customerDetails: 'Customer Details',
    businessInformation: 'Business Information',
    businessName: 'Business Name',
    ownerName: 'Owner Name',
    gstNumber: 'GST Number',
    registrationDate: 'Registration Date',
    contactInformation: 'Contact Information',
    phoneNumber: 'Phone Number',
    email: 'Email',
    address: 'Address',
    customerStatistics: 'Customer Statistics',
    totalOrders: 'Total Orders',
    totalSpent: 'Total Spent',
    avgOrderValue: 'Avg. Order Value',
    sendMessage: 'Send Message',
    orderHistory: 'Order History',
    viewFeedback: 'View Feedback'
  });

  useEffect(() => {
    // CRITICAL: Don't fetch until we have a valid user ID and customer ID
    if (!user?.id || !id) {
      console.log('CustomerDetails: Waiting for user ID or customer ID...');
      return;
    }
    console.log('CustomerDetails: Fetching details for customer:', id);
    fetchCustomerDetails();
  }, [id, user?.id]);

  useEffect(() => {
    const loadTranslations = async () => {
      const results = await Promise.all([
        translationService.translateText('Customer Details', currentLanguage),
        translationService.translateText('Business Information', currentLanguage),
        translationService.translateText('Business Name', currentLanguage),
        translationService.translateText('Owner Name', currentLanguage),
        translationService.translateText('GST Number', currentLanguage),
        translationService.translateText('Registration Date', currentLanguage),
        translationService.translateText('Contact Information', currentLanguage),
        translationService.translateText('Phone Number', currentLanguage),
        translationService.translateText('Email', currentLanguage),
        translationService.translateText('Address', currentLanguage),
        translationService.translateText('Customer Statistics', currentLanguage),
        translationService.translateText('Total Orders', currentLanguage),
        translationService.translateText('Total Spent', currentLanguage),
        translationService.translateText('Avg. Order Value', currentLanguage),
        translationService.translateText('Send Message', currentLanguage),
        translationService.translateText('Order History', currentLanguage),
        translationService.translateText('View Feedback', currentLanguage)
      ]);

      setTranslations({
        customerDetails: results[0].translatedText,
        businessInformation: results[1].translatedText,
        businessName: results[2].translatedText,
        ownerName: results[3].translatedText,
        gstNumber: results[4].translatedText,
        registrationDate: results[5].translatedText,
        contactInformation: results[6].translatedText,
        phoneNumber: results[7].translatedText,
        email: results[8].translatedText,
        address: results[9].translatedText,
        customerStatistics: results[10].translatedText,
        totalOrders: results[11].translatedText,
        totalSpent: results[12].translatedText,
        avgOrderValue: results[13].translatedText,
        sendMessage: results[14].translatedText,
        orderHistory: results[15].translatedText,
        viewFeedback: results[16].translatedText
      });
    };

    loadTranslations();
  }, [currentLanguage]);

  const fetchCustomerDetails = async () => {
    if (!user?.id || !id) return;
    setLoading(true);
    setLoadError(null);
    try {
      // `id` is the buyer's profile id (orders.user_id). A customer the seller
      // added by hand has no profile, so fall back to that `customers` row.
      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('id, phone_number, business_details, location_address, created_at')
        .eq('id', id)
        .maybeSingle();
      if (profileError) throw profileError;

      let manualRow: any = null;
      if (!profile) {
        const { data: row, error: rowError } = await supabase
          .from('customers')
          .select('*')
          .eq('id', id)
          .eq('seller_id', user.id)
          .maybeSingle();
        if (rowError) throw rowError;
        manualRow = row;
      }

      let linkedProfile: any = profile;
      if (!linkedProfile && manualRow?.retailer_profile_id) {
        const { data: linked, error: linkedError } = await supabase
          .from('profiles')
          .select('id, phone_number, business_details, location_address, created_at')
          .eq('id', manualRow.retailer_profile_id)
          .maybeSingle();
        if (linkedError) throw linkedError;
        linkedProfile = linked;
      }

      if (!linkedProfile && !manualRow) {
        setCustomer(null);
        setLoadError(userFacingError(null, 'Could not load customer details. Please try again.'));
        return;
      }

      // This seller's orders from this buyer. The buyer is orders.user_id.
      let orders: { total_amount: number | null; status: string | null; created_at: string }[] = [];
      if (linkedProfile?.id) {
        const { data: orderRows, error: ordersError } = await supabase
          .from('orders')
          .select('total_amount, status, created_at')
          .eq('seller_id', user.id)
          .eq('user_id', linkedProfile.id)
          .order('created_at', { ascending: false });
        if (ordersError) throw ordersError;
        orders = orderRows || [];
      }
      // Cancelled / rejected orders count as orders but not as money spent.
      const paidFor = orders.filter(o => !['cancelled', 'rejected'].includes(String(o.status || '').toLowerCase()));
      const totalSpent = paidFor.reduce((sum, o) => sum + (Number(o.total_amount) || 0), 0);

      const details = linkedProfile?.business_details || {};
      const formatAddress = (address: any) =>
        address && typeof address === 'object'
          ? Object.values(address).filter(Boolean).join(', ')
          : address || '';

      setCustomer({
        id: linkedProfile?.id || manualRow.id,
        business_name: details.shopName || manualRow?.business_name || '',
        owner_name: details.ownerName || manualRow?.owner_name || '',
        phone_number: linkedProfile?.phone_number || manualRow?.phone_number || '',
        email: manualRow?.email || undefined,
        address: formatAddress(details.address) || linkedProfile?.location_address || formatAddress(manualRow?.address),
        gst_number: details.gstNumber || manualRow?.gst_number || undefined,
        registration_date: linkedProfile?.created_at || manualRow?.created_at,
        stats: {
          total_orders: orders.length,
          total_spent: totalSpent,
          average_order_value: paidFor.length > 0 ? Math.round(totalSpent / paidFor.length) : 0,
          last_order_date: orders[0]?.created_at || '',
        },
      });
    } catch (error) {
      console.warn('Error fetching customer details:', error);
      setLoadError(userFacingError(error, 'Could not load customer details. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  if (!customer) {
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <IconButton icon="arrow-left" onPress={() => router.back()} accessibilityLabel="Back" />
          <Text variant="titleLarge">{translations.customerDetails}</Text>
          <View style={styles.headerRight} />
        </View>
        <View style={styles.centerState}>
          {loading ? (
            <ActivityIndicator size="large" />
          ) : (
            <>
              <Text variant="bodyLarge" style={styles.centerText}>{loadError}</Text>
              <Button mode="outlined" onPress={fetchCustomerDetails} style={styles.retryButton}>
                {translateNow('Try again')}
              </Button>
            </>
          )}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <IconButton
          icon="arrow-left"
          onPress={() => router.back()}
        />
        <Text variant="titleLarge">{translations.customerDetails}</Text>
        <View style={styles.headerRight} />
      </View>

      <ScrollView style={styles.content}>
        {/* Business Information */}
        <Card style={styles.section}>
          <Card.Content>
            <Text variant="titleMedium" style={styles.sectionTitle}>
              {translations.businessInformation}
            </Text>
            <List.Item
              title={translations.businessName}
              description={customer.business_name}
              left={props => <List.Icon {...props} icon="store" />}
            />
            <Divider />
            <List.Item
              title={translations.ownerName}
              description={customer.owner_name}
              left={props => <List.Icon {...props} icon="account" />}
            />
            <Divider />
            {customer.gst_number && (
              <>
                <List.Item
                  title={translations.gstNumber}
                  description={customer.gst_number}
                  left={props => <List.Icon {...props} icon="file-document" />}
                />
                <Divider />
              </>
            )}
            <List.Item
              title={translations.registrationDate}
              description={new Date(customer.registration_date).toLocaleDateString()}
              left={props => <List.Icon {...props} icon="calendar" />}
            />
          </Card.Content>
        </Card>

        {/* Contact Information */}
        <Card style={styles.section}>
          <Card.Content>
            <Text variant="titleMedium" style={styles.sectionTitle}>
              {translations.contactInformation}
            </Text>
            <List.Item
              title={translations.phoneNumber}
              description={customer.phone_number}
              left={props => <List.Icon {...props} icon="phone" />}
              right={props => (
                <IconButton
                  {...props}
                  icon="phone"
                  onPress={() => {/* Handle call */ }}
                />
              )}
            />
            <Divider />
            {customer.email && (
              <>
                <List.Item
                  title={translations.email}
                  description={customer.email}
                  left={props => <List.Icon {...props} icon="email" />}
                  right={props => (
                    <IconButton
                      {...props}
                      icon="email"
                      onPress={() => {/* Handle email */ }}
                    />
                  )}
                />
                <Divider />
              </>
            )}
            <List.Item
              title={translations.address}
              description={customer.address}
              left={props => <List.Icon {...props} icon="map-marker" />}
            />
          </Card.Content>
        </Card>

        {/* Business Stats */}
        <Card style={styles.section}>
          <Card.Content>
            <Text variant="titleMedium" style={styles.sectionTitle}>
              {translations.customerStatistics}
            </Text>
            <View style={styles.statsGrid}>
              <View style={styles.statItem}>
                <Text variant="titleLarge">{customer.stats.total_orders}</Text>
                <Text variant="bodySmall">{translations.totalOrders}</Text>
              </View>
              <View style={styles.statItem}>
                <Text variant="titleLarge" style={styles.amount}>
                  ₹{customer.stats.total_spent.toLocaleString()}
                </Text>
                <Text variant="bodySmall">{translations.totalSpent}</Text>
              </View>
              <View style={styles.statItem}>
                <Text variant="titleLarge" style={styles.amount}>
                  ₹{customer.stats.average_order_value.toLocaleString()}
                </Text>
                <Text variant="bodySmall">{translations.avgOrderValue}</Text>
              </View>
            </View>
          </Card.Content>
        </Card>

        {/* Quick Actions */}
        <View style={styles.actions}>
          <Button
            mode="contained"
            icon="history"
            onPress={() => {
              const orderHistoryParams = new URLSearchParams({ id: customer.id });
              router.push(`/(main)/wholesaler/customers/orders?${orderHistoryParams.toString()}`);
            }}
            style={styles.actionButton}
          >
            {translations.orderHistory}
          </Button>
          <Button
            mode="contained"
            icon="message"
            onPress={() => {
              const chatParams = new URLSearchParams({ customerId: customer.id });
              router.push(`/(main)/wholesaler/chat?${chatParams.toString()}`);
            }}
            style={styles.actionButton}
          >
            {translations.sendMessage}
          </Button>
          <Button
            mode="contained"
            icon="star"
            onPress={() => {
              const feedbackParams = new URLSearchParams({ id: customer.id });
              router.push(`/(main)/wholesaler/customers/feedback?${feedbackParams.toString()}`);
            }}
            style={styles.actionButton}
          >
            {translations.viewFeedback}
          </Button>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    paddingTop: 60,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e0e0',
  },
  headerRight: {
    width: 48,
  },
  content: {
    flex: 1,
  },
  section: {
    margin: 16,
    marginBottom: 0,
    elevation: 2,
  },
  sectionTitle: {
    marginBottom: 16,
    fontWeight: '600',
  },
  statsGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  statItem: {
    alignItems: 'center',
  },
  amount: {
    color: '#2196F3',
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    padding: 16,
    gap: 16,
  },
  actionButton: {
    flex: 1,
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  centerText: {
    textAlign: 'center',
    color: '#555',
  },
  retryButton: {
    marginTop: 16,
  },
});
