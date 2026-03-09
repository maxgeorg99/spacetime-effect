<template>
  <div :style="{ padding: '2rem', maxWidth: '900px', margin: '0 auto' }">
    <h1>SpacetimeDB Vue App</h1>

    <div :style="{ marginBottom: '1rem' }">
      Status:
      <strong :style="{ color: conn.isActive ? 'green' : 'red' }">
        {{ conn.isActive ? 'Connected' : 'Disconnected' }}
      </strong>
    </div>

    <div :style="{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2rem' }">
      <div>
        <h2>People ({{ people.length }})</h2>
        
        <form @submit.prevent="addPerson" :style="{ marginBottom: '1rem' }">
          <input
            type="text"
            placeholder="Enter name"
            v-model="name"
            :style="{ padding: '0.5rem', marginRight: '0.5rem' }"
            :disabled="!conn.isActive"
          />
          <button
            type="submit"
            :style="{ padding: '0.5rem 1rem' }"
            :disabled="!conn.isActive"
          >
            Add Person
          </button>
        </form>
        
        <p v-if="people.length === 0">No people yet. Add someone above!</p>
        <ul v-else>
          <li v-for="(person, index) in people" :key="index">
            {{ person.name }}
          </li>
        </ul>
      </div>

        <div>
          <h2>AI Chat</h2>

        <div 
          :style="{ 
            border: '1px solid #ccc', 
            borderRadius: '8px',
            height: '300px',
            overflowY: 'auto',
            padding: '1rem',
            marginBottom: '1rem',
            backgroundColor: '#f9f9f9'
          }"
        >
          <div v-if="aiMessages.length === 0" :style="{ color: '#666' }">
            No messages yet. Start a conversation!
          </div>
          <div 
            v-for="(msg, index) in aiMessages" 
            :key="index"
            :style="{ marginBottom: '1rem' }"
          >
            <div :style="{ fontWeight: 'bold', color: '#2196F3' }">
              You:
            </div>
            <div :style="{ marginLeft: '1rem', marginBottom: '0.5rem' }">
              {{ msg.prompt }}
            </div>
            <div :style="{ fontWeight: 'bold', color: '#4CAF50' }">
              AI:
            </div>
            <div :style="{ marginLeft: '1rem', whiteSpace: 'pre-wrap' }">
              {{ msg.response }}
            </div>
          </div>
          <div v-if="isLoading" :style="{ color: '#666', fontStyle: 'italic' }">
            Loading...
          </div>
        </div>

        <form @submit.prevent="sendPrompt" :style="{ display: 'flex', gap: '0.5rem' }">
          <input
            type="text"
            placeholder="Ask AI..."
            v-model="prompt"
            :style="{ flex: '1', padding: '0.5rem' }"
            :disabled="!conn.isActive || isLoading"
          />
          <button
            type="submit"
            :style="{ padding: '0.5rem 1rem' }"
            :disabled="!conn.isActive || !apiKey || isLoading || !prompt.trim()"
          >
            Send
          </button>
        </form>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { tables, reducers } from './module_bindings';
import { useSpacetimeDB, useTable, useReducer } from 'spacetimedb/vue';

const conn = useSpacetimeDB();
const name = ref('');
const prompt = ref('');
const isLoading = ref(false);

const apiKey = import.meta.env.VITE_OPENAI_API_KEY;

const [people] = useTable(tables.person);
const [aiMessages] = useTable(tables.aiMessage);

const addReducer = useReducer(reducers.add);

const addPerson = () => {
  if (!name.value.trim() || !conn.isActive) return;
  addReducer({ name: name.value });
  name.value = '';
};

const sendPrompt = async () => {
  if (!prompt.value.trim() || !apiKey || !conn.isActive || isLoading.value) return;
  
  isLoading.value = true;
  const currentPrompt = prompt.value;
  prompt.value = '';
  
  try {
    const dbConn = conn.getConnection();
    if (dbConn) {
      await dbConn.procedures.askAi({ prompt: currentPrompt, apiKey });
    }
  } catch (err) {
    console.error('Error calling AI:', err);
    alert(`Error: ${err}`);
  } finally {
    isLoading.value = false;
  }
};
</script>
