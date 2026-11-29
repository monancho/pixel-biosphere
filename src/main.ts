import { connect } from './bridge.ts'
import { mountObservatory } from './ui/observatory.ts'
import './style.css'
mountObservatory(document.querySelector<HTMLElement>('#app')!, connect())
