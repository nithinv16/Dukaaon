declare module 'expo-router' {
  import { ComponentProps, ComponentType } from 'react';

  /**
   * A destination. expo-router accepts either a plain path or an object carrying
   * route params; this declaration previously only allowed the string form, so
   * the object form failed to type-check even though it is the documented way to
   * pass params.
   */
  type Href = string | { pathname: string; params?: Record<string, any> };

  type NavigationApi = {
    push: (href: Href, options?: any) => void;
    replace: (href: Href, options?: any) => void;
    back: () => void;
    canGoBack: () => boolean;
  };

  export function useRouter(): NavigationApi;

  /**
   * Imperative navigation for code that is not a component — notification
   * handlers, deep links, background callbacks. The real package exports this;
   * this local declaration simply never listed it.
   */
  export const router: NavigationApi & {
    setParams: (params: Record<string, any>) => void;
  };
  
  export function useLocalSearchParams<T extends Record<string, string> = {}>(): T;
  
  export namespace Link {
    type Props = {
      href: string;
      asChild?: boolean;
      replace?: boolean;
    };
  }
  
  export const Link: ComponentType<ComponentProps<'a'> & Link.Props>;
  
  export namespace Stack {
    type Props = {
      screenOptions?: {
        headerShown?: boolean;
        gestureEnabled?: boolean;
        animation?: string;
      };
      children?: React.ReactNode;
    };
    
    type ScreenProps = {
      name: string;
      options?: {
        title?: string;
        headerTitle?: string;
        headerShown?: boolean;
        gestureEnabled?: boolean;
        redirect?: boolean;
        headerLeft?: () => React.ReactNode;
        headerRight?: () => React.ReactNode;
      };
    };
    
    export const Screen: ComponentType<ScreenProps>;
  }
  
  export const Stack: ComponentType<Stack.Props> & {
    Screen: typeof Stack.Screen;
  };
}