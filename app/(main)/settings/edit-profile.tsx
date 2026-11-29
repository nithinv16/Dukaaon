import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, Alert, Platform, ActivityIndicator, Linking } from 'react-native';
import { useRouter } from 'expo-router';
import { useEdgeToEdge } from '../../../utils/android15EdgeToEdge';
import { supabase } from '../../../services/supabase/supabase';
import { useAuthStore } from '../../../store/auth';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { getPreciseLocation, reverseGeocodeDetails } from '../../../utils/location';
import { stripPlusCode } from '../../../utils/plusCode';
import { successHaptic, tapHaptic, warningHaptic } from '../../../utils/haptics';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { callSupport } from '../../../constants/support';
import { userFacingError, withTimeout } from '../../../utils/userFacingError';
import { RADIUS, SF, SPACE, TYPE } from '../../../constants/shopfront';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import {
    FormField,
    NAV_CLEARANCE,
    PrimaryButton,
    SecondaryButton,
    StateMessage,
    TaskHeader,
} from '../../../components/settings/AccountUI';

const EDIT_PROFILE_TEXTS = {
    editProfile: 'Edit Shop & Profile',
    personalInfo: 'Personal Information',
    businessInfo: 'Business Information',
    phoneNumber: 'Phone Number',
    phoneReadOnly: 'This is your login number. To change your phone number, call support.',
    callSupport: 'Call Support',
    shopName: 'Shop Name',
    ownerName: 'Owner Name',
    address: 'Address',
    gstNumber: 'GST Number',
    location: 'Location',
    updateLocation: 'Update Location',
    currentLocation: 'Current Location',
    notSet: 'Not set',
    locationSaved: 'Location saved',
    locationHint: 'Stand inside your shop, then tap Update Location. We save the place where your phone is right now.',
    confirmShopTitle: 'Is this your shop?',
    confirmShopNoAddress: 'We found your location but could not read the address.',
    confirmShopSave: 'Yes, save',
    cancel: 'Cancel',
    approvalInfo: 'Changes to your profile are checked by our team before they show up.',
    submitChanges: 'Submit Changes for Approval',
    noChanges: 'No Changes',
    noChangesMessage: 'No changes were made to your profile.',
    changesSubmitted: 'Changes Submitted',
    changesSubmittedMessage: 'Your changes are sent for approval. We will update your profile after checking them.',
    pendingBanner: 'Your changes are sent for approval. Fields marked "Waiting for approval" will update after our team checks them.',
    waitingForApproval: 'Waiting for approval',
    locationSubmitted: 'Location Update Submitted',
    locationSubmittedMessage: 'Your location update has been submitted for approval.',
    locationFailed: 'Could not get your location. Try again near a door or window.',
    locationPermissionOff: 'Location permission is off. Allow it in Settings to update your shop location.',
    locationServicesOff: 'Location (GPS) is turned off on your phone. Turn it on and try again.',
    openSettings: 'Open Settings',
    error: 'Error',
    failedToLoad: 'Could not load your profile. Please try again.',
    failedToSubmit: 'Could not send your changes. Please try again.',
    loadingProfile: 'Loading profile...',
    retry: 'Retry',
    ok: 'OK',
    goBack: 'Go back',
};

// No email field: `profiles` has no email column and apply_profile_change_request
// ignores email, so it could never load or be saved (it made this screen fail
// with "column profiles.email does not exist").
type EditableField = 'shopName' | 'ownerName' | 'address' | 'gstNumber';
const EDITABLE_FIELDS: EditableField[] = ['shopName', 'ownerName', 'address', 'gstNumber'];

interface ProfileForm {
    phone_number: string;
    shopName: string;
    ownerName: string;
    address: string;
    gstNumber: string;
}

export default function EditProfile() {
    const router = useRouter();
    const user = useAuthStore(state => state.user);
    const { insets } = useEdgeToEdge({ statusBarStyle: 'dark' });

    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [updatingLocation, setUpdatingLocation] = useState(false);

    // Current profile values (from database)
    const [currentProfile, setCurrentProfile] = useState<ProfileForm>({
        phone_number: '',
        shopName: '',
        ownerName: '',
        address: '',
        gstNumber: '',
    });

    // Form values (editable)
    const [form, setForm] = useState<ProfileForm>({
        phone_number: '',
        shopName: '',
        ownerName: '',
        address: '',
        gstNumber: '',
    });

    // Current location
    const [currentLocation, setCurrentLocation] = useState<{ latitude: number | null; longitude: number | null; address: string | null }>({
        latitude: null,
        longitude: null,
        address: null,
    });

    const { t: translations } = useInstantTranslation(EDIT_PROFILE_TEXTS);

    // Values sent for approval but not yet applied. Shown in the form with a
    // "Waiting for approval" marker so the user can see what they submitted.
    const [pendingChanges, setPendingChanges] = useState<Partial<Record<EditableField, string>>>({});
    const [pendingLocation, setPendingLocation] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [reloadKey, setReloadKey] = useState(0);

    // Fetch current profile and any pending change requests
    useEffect(() => {
        const fetchProfile = async () => {
            if (!user?.id) {
                setLoading(false);
                setLoadError(EDIT_PROFILE_TEXTS.failedToLoad);
                return;
            }

            try {
                setLoading(true);
                setLoadError(null);
                const { data, error } = await withTimeout(
                    supabase
                        .from('profiles')
                        .select('phone_number, business_details, latitude, longitude, location_address')
                        .eq('id', user.id)
                        .single(),
                    15000
                );

                if (error) throw error;

                const businessDetails = data?.business_details || {};
                const profile: ProfileForm = {
                    phone_number: data?.phone_number || '',
                    shopName: businessDetails.shopName || '',
                    ownerName: businessDetails.ownerName || '',
                    address: businessDetails.address || '',
                    gstNumber: businessDetails.gstNumber || businessDetails.gstin || '',
                };

                // Pending requests are optional extra info: if this read fails
                // the form still works, it just won't show the pending marker.
                let pending: Partial<Record<EditableField, string>> = {};
                let locationPending = false;
                try {
                    const { data: requests, error: requestsError } = await withTimeout(
                        supabase
                            .from('profile_change_requests')
                            .select('requested_changes, created_at')
                            .eq('user_id', user.id)
                            .eq('status', 'pending')
                            .order('created_at', { ascending: true }),
                        10000
                    );
                    if (requestsError) throw requestsError;
                    for (const request of requests || []) {
                        const changes = (request as any)?.requested_changes || {};
                        for (const field of EDITABLE_FIELDS) {
                            if (typeof changes[field] === 'string') pending[field] = changes[field];
                        }
                        if (changes.latitude !== undefined || changes.longitude !== undefined) {
                            locationPending = true;
                        }
                    }
                } catch (pendingError) {
                    console.warn('Could not load pending profile changes:', pendingError);
                }

                setCurrentProfile(profile);
                setForm({ ...profile, ...pending });
                setPendingChanges(pending);
                setPendingLocation(locationPending);
                setCurrentLocation({
                    latitude: data?.latitude || null,
                    longitude: data?.longitude || null,
                    address: stripPlusCode(data?.location_address),
                });
            } catch (error) {
                console.error('Error fetching profile:', error);
                setLoadError(userFacingError(error, EDIT_PROFILE_TEXTS.failedToLoad));
            } finally {
                setLoading(false);
            }
        };

        fetchProfile();
    }, [user?.id, reloadKey]);

    // Handle form submission
    const handleSubmit = async () => {
        try {
            setSaving(true);
            tapHaptic();

            // Build current values and requested changes
            const currentValues: Record<string, any> = {};
            const requestedChanges: Record<string, any> = {};

            // Check which fields have changed. The phone number is the login
            // identity and can only be changed by support, so it is never sent.
            for (const field of EDITABLE_FIELDS) {
                const baseline = pendingChanges[field] ?? currentProfile[field];
                if (form[field] !== baseline) {
                    currentValues[field] = currentProfile[field];
                    requestedChanges[field] = form[field];
                }
            }

            // If no changes, show message
            if (Object.keys(requestedChanges).length === 0) {
                Alert.alert(translations.noChanges, translations.noChangesMessage);
                return;
            }

            // Submit change request for approval
            const { error } = await withTimeout(
                supabase
                    .from('profile_change_requests')
                    .insert({
                        user_id: user?.id,
                        user_role: 'retailer',
                        current_values: currentValues,
                        requested_changes: requestedChanges,
                        status: 'pending'
                    }),
                15000
            );

            if (error) throw error;

            // Keep the submitted values on screen, marked as pending.
            setPendingChanges(prev => ({ ...prev, ...requestedChanges }));

            successHaptic();
            Alert.alert(
                translations.changesSubmitted,
                translations.changesSubmittedMessage,
                [{ text: translations.ok }]
            );
        } catch (error) {
            console.error('Error submitting changes:', error);
            warningHaptic();
            Alert.alert(translations.error, userFacingError(error, EDIT_PROFILE_TEXTS.failedToSubmit));
        } finally {
            setSaving(false);
        }
    };

    // Location update: find where the phone is, show the address and ask the
    // user to confirm it is the shop before anything is sent. Retailers often
    // open this screen at home, and a wrong spot changes which sellers they see.
    const submitLocation = async (latitude: number, longitude: number, address: string | null) => {
        try {
            setUpdatingLocation(true);
            const { error } = await withTimeout(
                supabase
                    .from('profile_change_requests')
                    .insert({
                        user_id: user?.id,
                        user_role: 'retailer',
                        current_values: {
                            latitude: currentLocation.latitude,
                            longitude: currentLocation.longitude,
                            location_address: currentLocation.address,
                        },
                        requested_changes: {
                            latitude,
                            longitude,
                            ...(address ? { location_address: address } : {}),
                        },
                        status: 'pending'
                    }),
                15000
            );

            if (error) throw error;
            setPendingLocation(true);

            successHaptic();
            Alert.alert(
                translations.locationSubmitted,
                translations.locationSubmittedMessage,
                [{ text: translations.ok }]
            );
        } catch (error) {
            console.error('Error updating location:', error);
            warningHaptic();
            Alert.alert(translations.error, userFacingError(error, EDIT_PROFILE_TEXTS.failedToSubmit));
        } finally {
            setUpdatingLocation(false);
        }
    };

    const handleUpdateLocation = async () => {
        if (updatingLocation) return;
        setUpdatingLocation(true);
        // Fresh High/Balanced fix only: a coarse or day-old position must not
        // become the shop location (it decides which sellers deliver to you).
        const result = await getPreciseLocation();
        const details = result.status === 'ok'
            ? await reverseGeocodeDetails(result.coords.latitude, result.coords.longitude)
            : null;
        setUpdatingLocation(false);

        if (result.status !== 'ok') {
            warningHaptic();
            if (result.status === 'denied') {
                Alert.alert(translations.error, translations.locationPermissionOff, [
                    { text: translations.cancel, style: 'cancel' },
                    { text: translations.openSettings, onPress: () => Linking.openSettings().catch(() => undefined) },
                ]);
            } else {
                const message = result.status === 'services_off'
                    ? translations.locationServicesOff
                    : translations.locationFailed;
                Alert.alert(translations.error, message, [{ text: translations.ok }]);
            }
            return;
        }

        const { latitude, longitude } = result.coords;
        const address = details?.address ?? null;
        Alert.alert(
            translations.confirmShopTitle,
            address ?? translations.confirmShopNoAddress,
            [
                { text: translations.cancel, style: 'cancel' },
                { text: translations.confirmShopSave, onPress: () => submitLocation(latitude, longitude, address) },
            ]
        );
    };

    if (loading) {
        return (
            <View style={styles.container}>
                <TaskHeader title={translations.editProfile} onBack={() => router.back()} backLabel={translations.goBack} />
                <View style={styles.loadingContainer}>
                    <ActivityIndicator size="large" color={SF.awning} />
                    <Text style={styles.loadingText}>{translations.loadingProfile}</Text>
                </View>
            </View>
        );
    }

    if (loadError) {
        return (
            <View style={styles.container}>
                <TaskHeader title={translations.editProfile} onBack={() => router.back()} backLabel={translations.goBack} />
                <StateMessage
                    icon="alert-circle-outline"
                    message={loadError}
                    danger
                    actionLabel={translations.retry}
                    onAction={() => setReloadKey(k => k + 1)}
                >
                    <SecondaryButton
                        label={translations.goBack}
                        onPress={() => router.back()}
                        style={styles.stateSecondary}
                    />
                </StateMessage>
            </View>
        );
    }

    const hasPending = Object.keys(pendingChanges).length > 0 || pendingLocation;
    const pendingNote = (field: EditableField) =>
        pendingChanges[field] !== undefined ? (
            <View style={styles.pendingNote}>
                <MaterialCommunityIcons name="clock-outline" size={18} color={SF.awning} />
                <Text style={styles.pendingNoteText}>{translations.waitingForApproval}</Text>
            </View>
        ) : null;

    return (
        <View style={styles.container}>
            <TaskHeader title={translations.editProfile} onBack={() => router.back()} backLabel={translations.goBack} />

            <ScrollView
                style={styles.scrollView}
                contentContainerStyle={styles.scrollContent}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
            >
                {/* Info line */}
                <View style={styles.infoBanner}>
                    <MaterialCommunityIcons name="information-outline" size={22} color={SF.awning} />
                    <Text style={styles.infoBannerText}>{translations.approvalInfo}</Text>
                </View>

                {hasPending && (
                    <View style={styles.pendingBanner}>
                        <MaterialCommunityIcons name="clock-check-outline" size={22} color={SF.save} />
                        <Text style={styles.pendingBannerText}>{translations.pendingBanner}</Text>
                    </View>
                )}

                {/* Personal Information Section */}
                <View style={styles.section}>
                    <DisplayText style={styles.sectionTitle}>{translations.personalInfo}</DisplayText>

                    {/* Login identity: read-only, changed only through support. */}
                    <FormField
                        label={translations.phoneNumber}
                        value={form.phone_number}
                        editable={false}
                        icon="phone-outline"
                        trailingIcon="lock-outline"
                        helper={translations.phoneReadOnly}
                    >
                        <SecondaryButton
                            label={translations.callSupport}
                            icon="phone-outline"
                            onPress={callSupport}
                            style={styles.supportButton}
                        />
                    </FormField>

                </View>

                <View style={styles.band} />

                {/* Business Information Section */}
                <View style={styles.section}>
                    <DisplayText style={styles.sectionTitle}>{translations.businessInfo}</DisplayText>

                    <FormField
                        label={translations.shopName}
                        value={form.shopName}
                        onChangeText={(text) => setForm({ ...form, shopName: text })}
                        icon="storefront-outline"
                    >
                        {pendingNote('shopName')}
                    </FormField>

                    <FormField
                        label={translations.ownerName}
                        value={form.ownerName}
                        onChangeText={(text) => setForm({ ...form, ownerName: text })}
                        icon="account-outline"
                    >
                        {pendingNote('ownerName')}
                    </FormField>

                    <FormField
                        label={translations.address}
                        value={form.address}
                        onChangeText={(text) => setForm({ ...form, address: text })}
                        multiline
                        numberOfLines={3}
                        icon="map-marker-outline"
                    >
                        {pendingNote('address')}
                    </FormField>

                    <FormField
                        label={translations.gstNumber}
                        value={form.gstNumber}
                        onChangeText={(text) => setForm({ ...form, gstNumber: text })}
                        autoCapitalize="characters"
                        icon="file-document-outline"
                    >
                        {pendingNote('gstNumber')}
                    </FormField>
                </View>

                <View style={styles.band} />

                {/* Location Section */}
                <View style={styles.section}>
                    <DisplayText style={styles.sectionTitle}>{translations.location}</DisplayText>
                    <Text style={styles.locationHint}>{translations.locationHint}</Text>

                    <View style={styles.locationInfo}>
                        <View style={styles.iconWell}>
                            <MaterialCommunityIcons name="map-marker-outline" size={22} color={SF.awning} />
                        </View>
                        <View style={styles.locationText}>
                            <Text style={styles.locationLabel}>{translations.currentLocation}</Text>
                            <Text style={styles.locationValue}>
                                {currentLocation.latitude && currentLocation.longitude
                                    ? currentLocation.address ?? translations.locationSaved
                                    : translations.notSet}
                            </Text>
                            {pendingLocation && (
                                <View style={styles.pendingNoteInline}>
                                    <MaterialCommunityIcons name="clock-outline" size={18} color={SF.awning} />
                                    <Text style={styles.pendingNoteText}>{translations.waitingForApproval}</Text>
                                </View>
                            )}
                        </View>
                    </View>

                    <SecondaryButton
                        label={translations.updateLocation}
                        icon="crosshairs-gps"
                        onPress={handleUpdateLocation}
                        loading={updatingLocation}
                        disabled={updatingLocation}
                    />
                </View>

                <View style={styles.submitWrap}>
                    <PrimaryButton
                        label={translations.submitChanges}
                        onPress={handleSubmit}
                        loading={saving}
                        disabled={saving}
                    />
                </View>
            </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: SF.paper,
    },
    loadingContainer: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        padding: SPACE.xl,
    },
    loadingText: {
        ...TYPE.body,
        marginTop: 12,
        color: SF.ink2,
    },
    stateSecondary: {
        marginTop: SPACE.md,
        minWidth: 200,
    },
    scrollView: {
        flex: 1,
    },
    scrollContent: {
        paddingTop: SPACE.lg,
        // Clear the floating bottom nav and cart bar.
        paddingBottom: NAV_CLEARANCE,
    },
    infoBanner: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        backgroundColor: SF.cream,
        padding: SPACE.md,
        borderRadius: RADIUS.md,
        marginHorizontal: SPACE.lg,
        marginBottom: SPACE.md,
    },
    infoBannerText: {
        ...TYPE.meta,
        flex: 1,
        marginLeft: 10,
        color: SF.ink,
    },
    pendingBanner: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        backgroundColor: SF.wash,
        padding: SPACE.md,
        borderRadius: RADIUS.md,
        marginHorizontal: SPACE.lg,
        marginBottom: SPACE.md,
    },
    pendingBannerText: {
        ...TYPE.label,
        flex: 1,
        marginLeft: 10,
        color: SF.cocoa,
    },
    section: {
        paddingHorizontal: SPACE.lg,
        paddingTop: SPACE.md,
        paddingBottom: SPACE.sm,
    },
    sectionTitle: {
        fontSize: 18,
        lineHeight: 24,
        color: SF.cocoa,
        marginBottom: SPACE.md,
    },
    band: {
        height: 6,
        backgroundColor: SF.wash,
    },
    supportButton: {
        marginTop: SPACE.sm,
        alignSelf: 'flex-start',
    },
    pendingNote: {
        flexDirection: 'row',
        alignItems: 'center',
        marginTop: 6,
    },
    pendingNoteInline: {
        flexDirection: 'row',
        alignItems: 'center',
        marginTop: 4,
    },
    pendingNoteText: {
        ...TYPE.meta,
        marginLeft: 6,
        fontWeight: '600',
        color: SF.awning,
    },
    locationInfo: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: SPACE.md,
    },
    iconWell: {
        width: 40,
        height: 40,
        borderRadius: RADIUS.md,
        backgroundColor: SF.cream,
        alignItems: 'center',
        justifyContent: 'center',
    },
    locationText: {
        marginLeft: SPACE.md,
        flex: 1,
    },
    locationHint: {
        ...TYPE.body,
        color: SF.ink,
        marginTop: -SPACE.sm,
        marginBottom: SPACE.md,
    },
    locationLabel: {
        ...TYPE.meta,
        color: SF.ink2,
    },
    locationValue: {
        ...TYPE.body,
        color: SF.cocoa,
        marginTop: 2,
    },
    submitWrap: {
        paddingHorizontal: SPACE.lg,
        paddingTop: SPACE.lg,
    },
});
