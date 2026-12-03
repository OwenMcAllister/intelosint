export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      messages: {
        Row: {
          created_at: string
          excerpt: string | null
          id: string
          is_pgp_signed: boolean
          metadata: NonNullable<Json>
          persona_id: string
          posted_at: string
          signing_key_id: string | null
          url: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          excerpt?: string | null
          id?: string
          is_pgp_signed?: boolean
          metadata?: NonNullable<Json>
          persona_id?: string
          posted_at: string
          signing_key_id?: string | null
          url?: string | null
        }
        Update: {
          created_at?: string
          excerpt?: string | null
          id?: string
          is_pgp_signed?: boolean
          metadata?: NonNullable<Json>
          persona_id?: string
          posted_at?: string
          signing_key_id?: string | null
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "messages_persona_id_fkey"
            columns: ["persona_id"]
            isOneToOne: false
            referencedRelation: "personas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_signing_key_id_fkey"
            columns: ["signing_key_id"]
            isOneToOne: false
            referencedRelation: "pgp_keys"
            referencedColumns: ["id"]
          },
        ]
      }
      persona_links: {
        Row: {
          created_at: string
          evidence_url: string | null
          id: string
          link_type: Database["public"]["Enums"]["link_type"]
          rationale: string
          source_persona_id: string | null
          target_persona_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          evidence_url?: string | null
          id?: string
          link_type: Database["public"]["Enums"]["link_type"]
          rationale: string
          source_persona_id?: string | null
          target_persona_id?: string | null
        }
        Update: {
          created_at?: string
          evidence_url?: string | null
          id?: string
          link_type?: Database["public"]["Enums"]["link_type"]
          rationale?: string
          source_persona_id?: string | null
          target_persona_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "persona_links_source_persona_id_fkey"
            columns: ["source_persona_id"]
            isOneToOne: false
            referencedRelation: "personas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "persona_links_target_persona_id_fkey"
            columns: ["target_persona_id"]
            isOneToOne: false
            referencedRelation: "personas"
            referencedColumns: ["id"]
          },
        ]
      }
      persona_pgp_keys: {
        Row: {
          created_at: string
          persona_id: string
          pgp_key_id: string
          proof: Database["public"]["Enums"]["key_proof"]
          proof_url: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          persona_id: string
          pgp_key_id?: string
          proof: Database["public"]["Enums"]["key_proof"]
          proof_url?: string | null
        }
        Update: {
          created_at?: string
          persona_id?: string
          pgp_key_id?: string
          proof?: Database["public"]["Enums"]["key_proof"]
          proof_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "persona_pgp_keys_persona_id_fkey"
            columns: ["persona_id"]
            isOneToOne: false
            referencedRelation: "personas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "persona_pgp_keys_pgp_key_id_fkey"
            columns: ["pgp_key_id"]
            isOneToOne: false
            referencedRelation: "pgp_keys"
            referencedColumns: ["id"]
          },
        ]
      }
      personas: {
        Row: {
          actor_id: string | null
          avatar_path: string | null
          avatar_sha256: string | null
          avatar_source_url: string | null
          created_at: string
          first_seen: string | null
          handle: string
          id: string
          last_seen: string | null
          notes: string | null
          platform: string
          profile_url: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          avatar_path?: string | null
          avatar_sha256?: string | null
          avatar_source_url?: string | null
          created_at?: string
          first_seen?: string | null
          handle: string
          id: string
          last_seen?: string | null
          notes?: string | null
          platform: string
          profile_url?: string | null
          updated_at?: string | null
        }
        Update: {
          actor_id?: string | null
          avatar_path?: string | null
          avatar_sha256?: string | null
          avatar_source_url?: string | null
          created_at?: string
          first_seen?: string | null
          handle?: string
          id?: string
          last_seen?: string | null
          notes?: string | null
          platform?: string
          profile_url?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "personas_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "threat_actors"
            referencedColumns: ["id"]
          },
        ]
      }
      pgp_keys: {
        Row: {
          armored_key: string | null
          created_at: string
          fingerprint: string
          id: string
        }
        ComputedFields: never
        Insert: {
          armored_key?: string | null
          created_at?: string
          fingerprint: string
          id?: string
        }
        Update: {
          armored_key?: string | null
          created_at?: string
          fingerprint?: string
          id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          created_at: string
          id: string
          is_admin: boolean
          username: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_admin?: boolean
          username: string
        }
        Update: {
          created_at?: string
          id?: string
          is_admin?: boolean
          username?: string
        }
        Relationships: []
      }
      threat_actors: {
        Row: {
          aliases: string[]
          created_at: string
          id: string
          motivation: Database["public"]["Enums"]["actor_motivation"]
          name: string
          summary: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          aliases: string[]
          created_at?: string
          id?: string
          motivation?: Database["public"]["Enums"]["actor_motivation"]
          name: string
          summary?: string | null
          updated_at?: string | null
        }
        Update: {
          aliases?: string[]
          created_at?: string
          id?: string
          motivation?: Database["public"]["Enums"]["actor_motivation"]
          name?: string
          summary?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      watchlist: {
        Row: {
          actor_id: string | null
          created_at: string
          note: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          created_at?: string
          note?: string | null
          user_id?: string
        }
        Update: {
          actor_id?: string | null
          created_at?: string
          note?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "watchlist_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "threat_actors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "watchlist_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
    }
    Enums: {
      actor_motivation:
        | "financial"
        | "espionage"
        | "hacktivism"
        | "other"
        | "unknown"
      key_proof: "posted_on_profile" | "signed_message" | "keyserver_only"
      link_type:
        | "shared_pgp_key"
        | "signed_message"
        | "profile_cross_link"
        | "shared_onion_service"
        | "other"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      actor_motivation: [
        "financial",
        "espionage",
        "hacktivism",
        "other",
        "unknown",
      ],
      key_proof: ["posted_on_profile", "signed_message", "keyserver_only"],
      link_type: [
        "shared_pgp_key",
        "signed_message",
        "profile_cross_link",
        "shared_onion_service",
        "other",
      ],
    },
  },
} as const
