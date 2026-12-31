// Generated shape, kept by hand. `npm run types` regenerates it from the linked
// project but overwrites the convenience exports at the bottom, so re-add them.
// Each table lists its foreign keys under Relationships (supabase-js needs them
// to type embedded selects such as workspace_members -> profiles).

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string
          email: string
          full_name: string | null
          approved: boolean
          created_at: string
        }
        Insert: {
          id: string
          email: string
          full_name?: string | null
          approved?: boolean
          created_at?: string
        }
        Update: {
          id?: string
          email?: string
          full_name?: string | null
          approved?: boolean
          created_at?: string
        }
        Relationships: []
      }
      workspaces: {
        Row: {
          id: string
          owner_id: string | null
          type: 'personal' | 'campaign'
          name: string
          created_at: string
        }
        Insert: {
          id?: string
          owner_id?: string | null
          type: 'personal' | 'campaign'
          name: string
          created_at?: string
        }
        Update: {
          id?: string
          owner_id?: string | null
          type?: 'personal' | 'campaign'
          name?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspaces_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_members: {
        Row: {
          workspace_id: string
          user_id: string
          role: 'owner' | 'dm' | 'player'
          joined_at: string
        }
        Insert: {
          workspace_id: string
          user_id: string
          role: 'owner' | 'dm' | 'player'
          joined_at?: string
        }
        Update: {
          workspace_id?: string
          user_id?: string
          role?: 'owner' | 'dm' | 'player'
          joined_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workspace_members_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      folders: {
        Row: {
          id: string
          workspace_id: string
          name: string
          parent_id: string | null
          deleted_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          workspace_id: string
          name?: string
          parent_id?: string | null
          deleted_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          workspace_id?: string
          name?: string
          parent_id?: string | null
          deleted_at?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "folders_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "folders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "folders_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      kanban_columns: {
        Row: {
          id: string
          workspace_id: string
          name: string
          position: number
          color: string | null
          created_at: string
        }
        Insert: {
          id?: string
          workspace_id: string
          name: string
          position?: number
          color?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          workspace_id?: string
          name?: string
          position?: number
          color?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "kanban_columns_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      notes: {
        Row: {
          id: string
          workspace_id: string
          user_id: string | null
          title: string
          body: string
          dm_only: boolean
          yjs_state: string | null
          yjs_version: number
          folder_id: string | null
          kanban_column_id: string | null
          kanban_position: number | null
          timeline_position: number | null
          deleted_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          workspace_id: string
          user_id?: string | null
          title?: string
          body?: string
          dm_only?: boolean
          yjs_state?: string | null
          yjs_version?: number
          folder_id?: string | null
          kanban_column_id?: string | null
          kanban_position?: number | null
          timeline_position?: number | null
          deleted_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          workspace_id?: string
          user_id?: string | null
          title?: string
          body?: string
          dm_only?: boolean
          yjs_state?: string | null
          yjs_version?: number
          folder_id?: string | null
          kanban_column_id?: string | null
          kanban_position?: number | null
          timeline_position?: number | null
          deleted_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notes_folder_id_fkey"
            columns: ["folder_id"]
            isOneToOne: false
            referencedRelation: "folders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notes_kanban_column_id_fkey"
            columns: ["kanban_column_id"]
            isOneToOne: false
            referencedRelation: "kanban_columns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notes_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      note_links: {
        Row: {
          id: string
          source_id: string
          target_id: string
        }
        Insert: {
          id?: string
          source_id: string
          target_id: string
        }
        Update: {
          id?: string
          source_id?: string
          target_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "note_links_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "notes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "note_links_target_id_fkey"
            columns: ["target_id"]
            isOneToOne: false
            referencedRelation: "notes"
            referencedColumns: ["id"]
          },
        ]
      }
      tags: {
        Row: {
          id: string
          note_id: string
          name: string
        }
        Insert: {
          id?: string
          note_id: string
          name: string
        }
        Update: {
          id?: string
          note_id?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "tags_note_id_fkey"
            columns: ["note_id"]
            isOneToOne: false
            referencedRelation: "notes"
            referencedColumns: ["id"]
          },
        ]
      }
      invites: {
        Row: {
          id: string
          workspace_id: string
          token: string
          created_by: string
          expires_at: string
          used_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          workspace_id: string
          token?: string
          created_by: string
          expires_at: string
          used_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          workspace_id?: string
          token?: string
          created_by?: string
          expires_at?: string
          used_at?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "invites_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invites_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      is_approved: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      is_workspace_member: {
        Args: { p_workspace_id: string }
        Returns: boolean
      }
      workspace_role: {
        Args: { p_workspace_id: string }
        Returns: string | null
      }
      redeem_invite: {
        Args: { p_token: string }
        Returns: string
      }
      get_invite: {
        Args: { p_token: string }
        Returns: {
          workspace_id: string
          expires_at: string
          used_at: string | null
        }[]
      }
      can_access_collab_topic: {
        Args: { p_topic: string }
        Returns: boolean
      }
      create_campaign_workspace: {
        Args: { p_name: string }
        Returns: string
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

// Convenience re-exports
export type Tables<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Row']
export type TablesInsert<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Insert']
export type TablesUpdate<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Update']

export type Profile = Tables<'profiles'>
export type Workspace = Tables<'workspaces'>
export type WorkspaceMember = Tables<'workspace_members'>
export type Note = Tables<'notes'>
export type NoteLink = Tables<'note_links'>
export type Tag = Tables<'tags'>
export type Invite = Tables<'invites'>

export type WorkspaceRole = WorkspaceMember['role']
export type WorkspaceType = Workspace['type']
export type KanbanColumn = Tables<'kanban_columns'>
