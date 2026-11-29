import React from 'react';
import { View, StyleSheet } from 'react-native';
import { KycTextField } from './KycTextField';
import { SPACE } from '../../constants/shopfront';
import { BusinessDetails } from '../../types/kyc';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';

// Bundled in constants/translations/auth.ts.
const TEXTS = {
  shopName: 'Shop Name',
  streetAddress: 'Street Address',
  city: 'City',
  state: 'State',
  pinCode: 'PIN Code',
  gstinOptional: 'GSTIN (Optional)',
};

interface BusinessFormProps {
  values: BusinessDetails;
  onChange: (values: BusinessDetails) => void;
  errors: Partial<Record<keyof BusinessDetails, string>>;
}

export function BusinessForm({ values, onChange, errors }: BusinessFormProps) {
  const { t } = useInstantTranslation(TEXTS);
  const handleChange = (field: keyof BusinessDetails, value: string) => {
    if (field === 'address') {
      const [key, val] = value.split(':');
      onChange({
        ...values,
        address: {
          ...values.address,
          [key]: val,
        },
      });
    } else {
      onChange({
        ...values,
        [field]: value,
      });
    }
  };

  return (
    <View style={styles.container}>
      <KycTextField
        label={t.shopName}
        value={values.shopName}
        onChangeText={(value) => handleChange('shopName', value)}
        error={errors.shopName}
      />

      <KycTextField
        label={t.streetAddress}
        value={values.address.street}
        onChangeText={(value) => handleChange('address', `street:${value}`)}
      />

      <KycTextField
        label={t.city}
        value={values.address.city}
        onChangeText={(value) => handleChange('address', `city:${value}`)}
      />

      <KycTextField
        label={t.state}
        value={values.address.state}
        onChangeText={(value) => handleChange('address', `state:${value}`)}
      />

      <KycTextField
        label={t.pinCode}
        value={values.address.pincode}
        onChangeText={(value) => handleChange('address', `pincode:${value.replace(/\D/g, '').slice(0, 6)}`)}
        keyboardType="number-pad"
        maxLength={6}
        error={errors.address}
      />

      <KycTextField
        label={t.gstinOptional}
        value={values.gstin}
        onChangeText={(value) => handleChange('gstin', value.toUpperCase())}
        autoCapitalize="characters"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: SPACE.xl,
  },
});
