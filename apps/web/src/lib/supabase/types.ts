export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      checklists: {
        Row: {
          created_at: string | null
          id: string
          payload: Json
          project_id: string
          tenant_id: string
          tipo_etapa: Database["public"]["Enums"]["checklist_tipo_etapa"]
        }
        Insert: {
          created_at?: string | null
          id?: string
          payload?: Json
          project_id: string
          tenant_id: string
          tipo_etapa: Database["public"]["Enums"]["checklist_tipo_etapa"]
        }
        Update: {
          created_at?: string | null
          id?: string
          payload?: Json
          project_id?: string
          tenant_id?: string
          tipo_etapa?: Database["public"]["Enums"]["checklist_tipo_etapa"]
        }
        Relationships: [
          {
            foreignKeyName: "checklists_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "checklists_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      clients: {
        Row: {
          created_at: string | null
          endereco: string | null
          id: string
          nome: string
          opt_in_em?: string | null
          opt_out_em?: string | null
          telefone: string | null
          /** Mantido pelo banco (gatilho clients_telefone_e164) */
          telefone_e164?: string | null
          tenant_id: string
        }
        Insert: {
          created_at?: string | null
          endereco?: string | null
          id?: string
          nome: string
          opt_in_em?: string | null
          opt_out_em?: string | null
          telefone?: string | null
          tenant_id: string
        }
        Update: {
          created_at?: string | null
          endereco?: string | null
          id?: string
          nome?: string
          telefone?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "clients_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          cargo: string | null
          created_at: string | null
          id: string
          nome_completo: string | null
          role: string
          tenant_id: string
          updated_at: string | null
        }
        Insert: {
          cargo?: string | null
          created_at?: string | null
          id: string
          nome_completo?: string | null
          role?: string
          tenant_id: string
          updated_at?: string | null
        }
        Update: {
          cargo?: string | null
          created_at?: string | null
          id?: string
          nome_completo?: string | null
          role?: string
          tenant_id?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      project_eventos: {
        Row: {
          created_at: string
          criado_por: string | null
          de_etapa: Database["public"]["Enums"]["project_status"] | null
          id: string
          mensagem: string | null
          origem: string
          para_etapa: Database["public"]["Enums"]["project_status"] | null
          project_id: string
          tenant_id: string
          tipo: string
        }
        Insert: {
          created_at?: string
          criado_por?: string | null
          de_etapa?: Database["public"]["Enums"]["project_status"] | null
          id?: string
          mensagem?: string | null
          origem?: string
          para_etapa?: Database["public"]["Enums"]["project_status"] | null
          project_id: string
          tenant_id?: string
          tipo: string
        }
        Update: {
          created_at?: string
          criado_por?: string | null
          de_etapa?: Database["public"]["Enums"]["project_status"] | null
          id?: string
          mensagem?: string | null
          origem?: string
          para_etapa?: Database["public"]["Enums"]["project_status"] | null
          project_id?: string
          tenant_id?: string
          tipo?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_eventos_criado_por_fkey"
            columns: ["criado_por"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_eventos_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_eventos_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      projects: {
        Row: {
          client_id: string
          created_at: string | null
          data_prevista_instalacao: string | null
          etapa_desde: string
          id: string
          proximo_followup_at: string | null
          status: Database["public"]["Enums"]["project_status"] | null
          tenant_id: string
          titulo_ambiente: string | null
          ultimo_contato_cliente_at: string | null
          ultimo_contato_nosso_at: string | null
        }
        Insert: {
          client_id: string
          created_at?: string | null
          data_prevista_instalacao?: string | null
          etapa_desde?: string
          id?: string
          proximo_followup_at?: string | null
          status?: Database["public"]["Enums"]["project_status"] | null
          tenant_id: string
          titulo_ambiente?: string | null
          ultimo_contato_cliente_at?: string | null
          ultimo_contato_nosso_at?: string | null
        }
        Update: {
          client_id?: string
          created_at?: string | null
          data_prevista_instalacao?: string | null
          etapa_desde?: string
          id?: string
          proximo_followup_at?: string | null
          status?: Database["public"]["Enums"]["project_status"] | null
          tenant_id?: string
          titulo_ambiente?: string | null
          ultimo_contato_cliente_at?: string | null
          ultimo_contato_nosso_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "projects_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "projects_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_mensagens: {
        // Só leitura no app: quem grava é a função wa-webhook (service_role)
        Row: {
          autor: "cliente" | "equipe_app" | "sistema"
          client_id: string | null
          contato_e164: string | null
          direcao: "entrada" | "saida"
          enviada_em: string
          id: string
          midia_id: string | null
          midia_path: string | null
          project_id: string | null
          raw: Json | null
          recebida_em: string
          tenant_id: string
          texto: string | null
          tipo: string
          wa_message_id: string
        }
        Insert: { [_ in never]: never }
        Update: { [_ in never]: never }
        Relationships: [
          {
            foreignKeyName: "whatsapp_mensagens_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_contas: {
        Row: {
          ativo: boolean
          criado_em: string
          id: string
          phone_number_id: string
          provedor: string
          tenant_id: string
          waba_id: string | null
        }
        Insert: { [_ in never]: never }
        Update: {
          ativo?: boolean
        }
        Relationships: []
      }
      tenants: {
        Row: {
          cnpj: string
          created_at: string | null
          id: string
          logo_url: string | null
          nome_fantasia: string
          telefone: string | null
        }
        Insert: {
          cnpj: string
          created_at?: string | null
          id?: string
          logo_url?: string | null
          nome_fantasia: string
          telefone?: string | null
        }
        Update: {
          cnpj?: string
          created_at?: string | null
          id?: string
          logo_url?: string | null
          nome_fantasia?: string
          telefone?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      mover_etapa: {
        Args: {
          p_project_id: string
          p_para: Database["public"]["Enums"]["project_status"]
          p_origem?: string
          p_motivo?: string | null
        }
        Returns: Database["public"]["Enums"]["project_status"]
      }
      criar_lead: {
        Args: {
          p_nome: string
          p_telefone?: string | null
          p_observacao?: string | null
        }
        Returns: string
      }
      salvar_briefing: {
        Args: {
          p_project_id: string | null
          p_cliente: Json
          p_projeto: Json
          p_payload: Json
        }
        Returns: string
      }
    }
    Enums: {
      checklist_tipo_etapa: "pre_producao" | "saida" | "instalacao"
      project_status:
        | "novo_contato"
        | "em_conversa"
        | "visita"
        | "orcamento"
        | "fechado"
        | "pre_producao"
        | "producao"
        | "instalacao"
        | "concluido"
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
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
      checklist_tipo_etapa: ["pre_producao", "saida", "instalacao"],
      project_status: [
        "novo_contato",
        "em_conversa",
        "visita",
        "orcamento",
        "fechado",
        "pre_producao",
        "producao",
        "instalacao",
        "concluido",
      ],
    },
  },
} as const
